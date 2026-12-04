import "server-only";

import { randomBytes } from "node:crypto";

import { compareAndSet } from "@/sanity/lib/cas";
import { writeClient } from "@/sanity/lib/write-client";

import type { PlanQuiz } from "./quiz";
import type { PlanVideo } from "./youtube";

export interface PlanLesson extends PlanVideo {
  _key: string;
  title: string;
  objective: string;
  completedAt: string | null;
  quizScore: number | null;
  quizTotal: number | null;
  quiz: PlanQuiz | null;
  /** Other acceptable videos found at build time, for "swap video". Empty on plans built before it. */
  alternates: PlanVideo[];
}

export interface PlanModule {
  _key: string;
  title: string;
  lessons: PlanLesson[];
}

/** What a plan shows while its videos are still being found: the designed syllabus, no videos yet. */
export interface OutlineModule {
  _key: string;
  title: string;
  lessons: { _key: string; title: string; objective: string }[];
}

/**
 * `building`: the syllabus exists and videos are being found in the background. `ready`: playable.
 * `failed`: the build stopped; `build.error` says why in learner-safe words. Plans saved before
 * background builds have no status and are ready.
 */
export type PlanStatus = "building" | "ready" | "failed";

export interface PlanBuild {
  stage: "finding" | "choosing" | null;
  /** Lessons whose candidate videos have been looked up. */
  done: number;
  total: number;
  error: string | null;
}

export interface Plan {
  key: string;
  goal: string;
  level: string;
  pace: string;
  title: string;
  summary: string;
  createdAt: string;
  status: PlanStatus;
  build: PlanBuild;
  outline: OutlineModule[];
  modules: PlanModule[];
  shared: boolean;
  shareId: string | null;
}

/** A build still running after this long was cut off (the function hit its time limit or crashed). */
export const STALE_BUILD_MS = 3 * 60 * 1000;

export const STALE_BUILD_ERROR = "This plan didn't finish building. Delete it and build it again.";

/**
 * The owner is part of the id, so a plan can only ever be addressed through its owner's session:
 * another learner's key resolves to a different, nonexistent document. The dot keeps it private.
 */
export function planId(userId: string, key: string) {
  return `plan.${userId}.${key}`;
}

export const PLAN_KEY_PATTERN = /^[a-f0-9]{10}$/;

const VIDEO_FIELDS = `videoId, videoUrl, videoTitle, channel, durationSeconds, thumbnailUrl`;

const PLAN_LESSON_FIELDS = `
  _key, title, objective, ${VIDEO_FIELDS},
  completedAt, quizScore, quizTotal, quiz,
  "alternates": coalesce(alternates[]{${VIDEO_FIELDS}}, [])
`;

const PLAN_FIELDS = `
  "key": string::split(_id, ".")[2], goal, level, pace, title, summary, createdAt,
  status, buildStage, buildDone, buildTotal, buildError, buildStartedAt,
  "outline": coalesce(outline[]{_key, title, lessons[]{_key, title, objective}}, []),
  "modules": coalesce(modules[]{_key, title, lessons[]{${PLAN_LESSON_FIELDS}}}, []),
  "shared": coalesce(shared, false), shareId
`;

interface RawPlan extends Omit<Plan, "status" | "build"> {
  status: PlanStatus | null;
  buildStage: PlanBuild["stage"];
  buildDone: number | null;
  buildTotal: number | null;
  buildError: string | null;
  buildStartedAt: string | null;
}

/** Fills the build fields, and reports a build that outlived any function as failed. */
export function normalizePlan(raw: RawPlan, now = Date.now()): Plan {
  const { buildStage, buildDone, buildTotal, buildError, buildStartedAt, status, ...rest } = raw;
  const stale =
    status === "building" && (!buildStartedAt || now - Date.parse(buildStartedAt) > STALE_BUILD_MS);
  return {
    ...rest,
    status: stale ? "failed" : (status ?? "ready"),
    build: {
      stage: buildStage ?? null,
      done: buildDone ?? 0,
      total: buildTotal ?? 0,
      error: stale ? STALE_BUILD_ERROR : (buildError ?? null),
    },
  };
}

/** Sanity arrays of objects need `_key` and `_type` on every item. */
function storedLesson(lesson: PlanLesson) {
  return {
    ...lesson,
    _type: "planLesson",
    quiz: lesson.quiz ?? undefined,
    alternates: lesson.alternates.map((video) => ({ ...video, _key: video.videoId, _type: "planVideo" })),
  };
}

export function storedModules(modules: PlanModule[]) {
  return modules.map((module) => ({
    _key: module._key,
    _type: "planModule",
    title: module.title,
    lessons: module.lessons.map(storedLesson),
  }));
}

function newKey() {
  return randomBytes(5).toString("hex");
}

/** Saves a ready plan (a copy of a shared one) for its owner and returns its key. */
export async function createPlan(
  userId: string,
  plan: Pick<Plan, "goal" | "level" | "pace" | "title" | "summary" | "modules">,
): Promise<string> {
  const key = newKey();
  await writeClient.create({
    _id: planId(userId, key),
    _type: "plan",
    userId,
    goal: plan.goal,
    level: plan.level,
    pace: plan.pace,
    title: plan.title,
    summary: plan.summary,
    createdAt: new Date().toISOString(),
    status: "ready",
    modules: storedModules(plan.modules),
  });
  return key;
}

/**
 * Saves a plan whose syllabus is designed but whose videos are still to be found, and returns its
 * key. The background build fills `modules` and flips the status.
 */
export async function createBuildingPlan(
  userId: string,
  plan: Pick<Plan, "goal" | "level" | "pace" | "title" | "summary" | "outline">,
): Promise<string> {
  const key = newKey();
  const now = new Date().toISOString();
  await writeClient.create({
    _id: planId(userId, key),
    _type: "plan",
    userId,
    goal: plan.goal,
    level: plan.level,
    pace: plan.pace,
    title: plan.title,
    summary: plan.summary,
    createdAt: now,
    status: "building",
    buildStage: "finding",
    buildDone: 0,
    buildTotal: plan.outline.reduce((sum, module) => sum + module.lessons.length, 0),
    buildStartedAt: now,
    outline: plan.outline.map((module) => ({
      _key: module._key,
      _type: "planOutlineModule",
      title: module.title,
      lessons: module.lessons.map((lesson) => ({ ...lesson, _type: "planOutlineLesson" })),
    })),
    modules: [],
  });
  return key;
}

/** Owner-only by construction; null for a missing plan or someone else's key. */
export async function getPlan(userId: string, key: string): Promise<Plan | null> {
  if (!PLAN_KEY_PATTERN.test(key)) return null;
  const raw = await writeClient.fetch<RawPlan | null>(`*[_id == $id && userId == $userId][0]{${PLAN_FIELDS}}`, {
    id: planId(userId, key),
    userId,
  }, { cache: "no-store" });
  return raw ? normalizePlan(raw) : null;
}

/** The learner's plans, newest first. */
export async function listPlans(userId: string): Promise<Plan[]> {
  const raw = await writeClient.fetch<RawPlan[]>(
    `*[_type == "plan" && userId == $userId] | order(createdAt desc){${PLAN_FIELDS}}`,
    { userId },
    { cache: "no-store" },
  );
  return raw.map((plan) => normalizePlan(plan));
}

/** Deletes one of the learner's plans (a key belonging to someone else addresses nothing). */
export async function deletePlan(userId: string, key: string) {
  await writeClient.delete(planId(userId, key));
}

type LessonFields = Partial<Pick<PlanLesson, "completedAt" | "quizScore" | "quizTotal" | "quiz">>;

/**
 * Race-safe change to one lesson of the learner's own plan: reads the plan with its revision, lets
 * `change` compute the new fields from the lesson as stored, and commits only if nothing wrote in
 * between (retrying otherwise). `change` returns `fields: null` to write nothing. Resolves to null
 * when the plan or lesson does not exist for this owner. The module is addressed by key: a
 * wildcard over modules is silently ignored by the API.
 */
export async function changePlanLesson<Result>(
  userId: string,
  key: string,
  lessonKey: string,
  change: (lesson: PlanLesson) => { fields: LessonFields | null; result: Result },
): Promise<Result | null> {
  if (!PLAN_KEY_PATTERN.test(key)) return null;
  const id = planId(userId, key);
  return compareAndSet(
    id,
    async () =>
      (await writeClient.fetch<{ _rev: string; modules: PlanModule[] } | null>(
        `*[_id == $id && userId == $userId][0]{_rev, "modules": coalesce(modules[]{_key, lessons[]{${PLAN_LESSON_FIELDS}}}, [])}`,
        { id, userId },
        { cache: "no-store" },
      )) ?? { _rev: "", modules: [] },
    (doc) => {
      const planModule = doc.modules.find((item) => item.lessons.some((lesson) => lesson._key === lessonKey));
      const lesson = planModule?.lessons.find((item) => item._key === lessonKey);
      if (!planModule || !lesson) return { patch: null, result: null };
      const { fields, result } = change(lesson);
      if (!fields) return { patch: null, result };
      const path = `modules[_key=="${planModule._key}"].lessons[_key=="${lessonKey}"]`;
      const set = Object.fromEntries(Object.entries(fields).map(([name, value]) => [`${path}.${name}`, value]));
      return { patch: (patch) => patch.set(set), result };
    },
  );
}

/**
 * Race-safe change to a ready plan's whole syllabus (edits): `change` gets the modules as stored and
 * returns the next ones, or null to write nothing. Null when the plan is missing or not ready.
 */
export async function changePlanModules<Result>(
  userId: string,
  key: string,
  change: (modules: PlanModule[]) => { modules: PlanModule[] | null; result: Result },
): Promise<Result | null> {
  if (!PLAN_KEY_PATTERN.test(key)) return null;
  const id = planId(userId, key);
  return compareAndSet(
    id,
    async () =>
      (await writeClient.fetch<{ _rev: string; status: PlanStatus | null; modules: PlanModule[] } | null>(
        `*[_id == $id && userId == $userId][0]{_rev, status, "modules": coalesce(modules[]{_key, title, lessons[]{${PLAN_LESSON_FIELDS}}}, [])}`,
        { id, userId },
        { cache: "no-store" },
      )) ?? { _rev: "", status: null, modules: [] },
    (doc) => {
      if (!doc._rev || (doc.status && doc.status !== "ready")) return { patch: null, result: null };
      const { modules, result } = change(doc.modules);
      if (!modules) return { patch: null, result };
      return { patch: (patch) => patch.set({ modules: storedModules(modules) }), result };
    },
  );
}

/** A lesson of a loaded plan, with its position and the keys a later update addresses it by. */
export function findLesson(plan: Plan, lessonKey: string) {
  const flat = plan.modules.flatMap((module) => module.lessons);
  const index = flat.findIndex((lesson) => lesson._key === lessonKey);
  if (index < 0) return null;
  const moduleKey = plan.modules.find((module) => module.lessons.some((lesson) => lesson._key === lessonKey))!._key;
  return { lesson: flat[index], index, flat, target: { moduleKey, lessonKey } };
}
