import "server-only";

import { captureServerEvent } from "@/lib/analytics/llm";
import { writeClient } from "@/sanity/lib/write-client";

import { pickVideos } from "./pick";
import { planId, storedModules, type OutlineModule, type PlanModule } from "./store";
import { videoCandidates, YouTubeQuotaError, type PlanVideo } from "./youtube";

/** A plan needs at least this many matched lessons to be worth keeping. */
export const MIN_LESSONS = 6;

/** Parallel YouTube lookups per build: fast, without bursting the API. */
const CONCURRENCY = 4;

/** What the learner reads when a build fails. Fixed strings: provider messages never reach a plan. */
export const BUILD_ERRORS = {
  quota: "Plan building has reached today's YouTube limit. Please try again tomorrow.",
  notEnough: "We couldn't find enough good videos for that goal. Try wording it differently.",
  unexpected: "Something went wrong while finding videos. Please try again.",
} as const;

export interface OutlineLesson {
  title: string;
  objective: string;
  /** The YouTube search the syllabus designer wrote for this lesson. */
  query: string;
}

export interface BuildInput {
  userId: string;
  key: string;
  title: string;
  modules: { title: string; lessons: OutlineLesson[] }[];
  traceId?: string;
}

/** The syllabus as stored while building: keys fixed now, so lessons keep them once videos arrive. */
export function outlineOf(modules: BuildInput["modules"]): OutlineModule[] {
  return modules.map((module, m) => ({
    _key: `m${m}`,
    title: module.title,
    lessons: module.lessons.map((lesson, l) => ({ _key: `${m}-${l}`, title: lesson.title, objective: lesson.objective })),
  }));
}

/** Runs `work` over `items` with at most `limit` in flight, keeping order. */
async function mapLimited<T, R>(items: T[], limit: number, work: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const index = next++;
      results[index] = await work(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/**
 * Finds a video for every lesson of a plan that was saved with only its syllabus, reporting progress
 * on the plan as it goes, then marks it ready or failed. Runs after the response (`after()`), so it
 * never throws: every failure ends as `status: "failed"` with a fixed, learner-safe message.
 */
export async function buildPlanVideos(input: BuildInput): Promise<"ready" | "failed"> {
  const id = planId(input.userId, input.key);
  const startedAt = Date.now();
  const lessons = input.modules.flatMap((module, m) => module.lessons.map((lesson, l) => ({ ...lesson, m, l })));

  const fail = async (error: string, reason: string) => {
    await writeClient.patch(id).set({ status: "failed", buildError: error, buildStage: null }).commit().catch(() => undefined);
    captureServerEvent("plan_build_finished", input.userId, {
      outcome: "failed",
      reason,
      lessons_planned: lessons.length,
      duration_ms: Date.now() - startedAt,
    });
    return "failed" as const;
  };

  try {
    let candidates: PlanVideo[][];
    try {
      candidates = await mapLimited(lessons, CONCURRENCY, async (lesson) => {
        const found = await videoCandidates(lesson.query).catch((error) => {
          if (error instanceof YouTubeQuotaError) throw error;
          return [] as PlanVideo[];
        });
        // Progress the learner sees: one more lesson looked up. `inc` is atomic, so parallel
        // lookups never lose a count.
        await writeClient.patch(id).inc({ buildDone: 1 }).commit().catch(() => undefined);
        return found;
      });
    } catch (error) {
      if (error instanceof YouTubeQuotaError) {
        captureServerEvent("youtube_quota_exhausted", input.userId, { feature: "plan_build" });
        return await fail(BUILD_ERRORS.quota, "youtube_quota");
      }
      throw error;
    }

    await writeClient.patch(id).set({ buildStage: "choosing" }).commit();
    const picked = await pickVideos(input.title, lessons, candidates, { traceId: input.traceId, distinctId: input.userId });

    const modules: PlanModule[] = input.modules
      .map((module, m) => ({
        _key: `m${m}`,
        title: module.title,
        lessons: lessons.flatMap((lesson, index) => {
          const { video, alternates } = picked[index];
          if (lesson.m !== m || !video) return [];
          return [{
            _key: `${m}-${lesson.l}`,
            title: lesson.title,
            objective: lesson.objective,
            ...video,
            alternates,
            completedAt: null,
            quizScore: null,
            quizTotal: null,
            quiz: null,
          }];
        }),
      }))
      .filter((module) => module.lessons.length > 0);

    const matched = modules.reduce((sum, module) => sum + module.lessons.length, 0);
    if (matched < MIN_LESSONS) return await fail(BUILD_ERRORS.notEnough, "not_enough_videos");

    await writeClient
      .patch(id)
      .set({ status: "ready", buildStage: null, buildError: null, modules: storedModules(modules) })
      .unset(["outline"])
      .commit();

    captureServerEvent("plan_build_finished", input.userId, {
      outcome: "ready",
      lessons_planned: lessons.length,
      lessons_matched: matched,
      duration_ms: Date.now() - startedAt,
    });
    return "ready";
  } catch (error) {
    console.error("[plans/build]", error);
    return await fail(BUILD_ERRORS.unexpected, "unexpected");
  }
}
