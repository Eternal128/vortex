import "server-only";

import { randomBytes } from "node:crypto";

import { compareAndSet } from "@/sanity/lib/cas";
import { writeClient } from "@/sanity/lib/write-client";

import { createPlan, PLAN_KEY_PATTERN, planId, type PlanModule } from "./store";
import type { PlanQuiz } from "./quiz";
import type { PlanVideo } from "./youtube";

/**
 * Public, read-only links to a plan. The link carries a random share id, never the owner's id or the
 * plan key; turning sharing off makes the link stop resolving at once, because every read requires
 * `shared == true`.
 */

export const SHARE_ID_PATTERN = /^[a-f0-9]{16}$/;

export function sharedPlanHref(shareId: string, lessonKey?: string) {
  return lessonKey ? `/shared/${shareId}/${lessonKey}` : `/shared/${shareId}`;
}

/** What a shared page may show: display fields only. No owner, no goal text, no progress, no quiz. */
export interface SharedPlan {
  title: string;
  summary: string;
  level: string;
  pace: string;
  modules: {
    _key: string;
    title: string;
    lessons: (PlanVideo & { _key: string; title: string; objective: string })[];
  }[];
}

const SHARED_READY = `_type == "plan" && shareId == $shareId && shared == true && (!defined(status) || status == "ready")`;

const VIDEO_FIELDS = `videoId, videoUrl, videoTitle, channel, durationSeconds, thumbnailUrl`;

/** Turns sharing on or off for the owner's ready plan; the share id is minted once and reused. */
export async function setPlanSharing(userId: string, key: string, shared: boolean): Promise<{ shared: boolean; shareId: string | null } | null> {
  if (!PLAN_KEY_PATTERN.test(key)) return null;
  const id = planId(userId, key);
  return compareAndSet<{ _rev: string; status: string | null; shareId: string | null }, { shared: boolean; shareId: string | null } | null>(
    id,
    async () =>
      (await writeClient.fetch<{ _rev: string; status: string | null; shareId: string | null } | null>(
        `*[_id == $id && userId == $userId][0]{_rev, status, shareId}`,
        { id, userId },
        { cache: "no-store" },
      )) ?? { _rev: "", status: null, shareId: null },
    (doc) => {
      if (!doc._rev || (doc.status && doc.status !== "ready")) return { patch: null, result: null };
      const shareId = doc.shareId ?? (shared ? randomBytes(8).toString("hex") : null);
      return { patch: (patch) => patch.set({ shared, ...(shareId ? { shareId } : {}) }), result: { shared, shareId } };
    },
  );
}

/** A shared plan for its public page, or null when the link is unknown or sharing is off. */
export async function getSharedPlan(shareId: string): Promise<SharedPlan | null> {
  if (!SHARE_ID_PATTERN.test(shareId)) return null;
  return writeClient.fetch<SharedPlan | null>(
    `*[${SHARED_READY}][0]{
      title, summary, level, pace,
      "modules": coalesce(modules[]{_key, title, lessons[]{_key, title, objective, ${VIDEO_FIELDS}}}, [])
    }`,
    { shareId },
    { cache: "no-store" },
  );
}

/**
 * Saves a copy of a shared plan as the learner's own: the syllabus, videos and alternates, and the
 * quizzes already written (they are about the same videos), with no progress. Costs no model or
 * YouTube quota. Null when the link no longer resolves.
 */
export async function copySharedPlan(userId: string, shareId: string): Promise<string | null> {
  if (!SHARE_ID_PATTERN.test(shareId)) return null;
  const source = await writeClient.fetch<{
    goal: string;
    level: string;
    pace: string;
    title: string;
    summary: string;
    modules: (Omit<PlanModule, "lessons"> & {
      lessons: (PlanVideo & { _key: string; title: string; objective: string; quiz: PlanQuiz | null; alternates: PlanVideo[] })[];
    })[];
  } | null>(
    `*[${SHARED_READY}][0]{
      goal, level, pace, title, summary,
      "modules": coalesce(modules[]{_key, title, lessons[]{
        _key, title, objective, ${VIDEO_FIELDS}, quiz,
        "alternates": coalesce(alternates[]{${VIDEO_FIELDS}}, [])
      }}, [])
    }`,
    { shareId },
    { cache: "no-store" },
  );
  if (!source) return null;

  return createPlan(userId, {
    goal: source.goal,
    level: source.level,
    pace: source.pace,
    title: source.title,
    summary: source.summary,
    modules: source.modules.map((module) => ({
      _key: module._key,
      title: module.title,
      lessons: module.lessons.map((lesson) => ({
        ...lesson,
        completedAt: null,
        quizScore: null,
        quizTotal: null,
        quiz: lesson.quiz ?? null,
      })),
    })),
  });
}
