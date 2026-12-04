import type { PlanLesson, PlanModule } from "./store";
import type { PlanVideo } from "./youtube";

/**
 * Learner edits to a ready plan, as a pure function over its modules so every rule is unit-tested
 * and the route only has to apply the result with compare-and-set. Client-safe: no server imports.
 */

export type Direction = "up" | "down";

export type PlanEdit =
  | { op: "swapVideo"; lessonKey: string }
  | { op: "removeLesson"; lessonKey: string }
  | { op: "moveLesson"; lessonKey: string; direction: Direction }
  | { op: "moveModule"; moduleKey: string; direction: Direction };

export type PlanEditError = "not_found" | "no_alternate" | "last_lesson" | "at_edge";

export type PlanEditResult = { modules: PlanModule[] } | { error: PlanEditError };

const VIDEO_KEYS = ["videoId", "videoUrl", "videoTitle", "channel", "durationSeconds", "thumbnailUrl"] as const;

function videoOf(lesson: PlanLesson): PlanVideo {
  return Object.fromEntries(VIDEO_KEYS.map((key) => [key, lesson[key]])) as unknown as PlanVideo;
}

function locate(modules: PlanModule[], lessonKey: string) {
  for (const [m, module] of modules.entries()) {
    const l = module.lessons.findIndex((lesson) => lesson._key === lessonKey);
    if (l >= 0) return { m, l };
  }
  return null;
}

function swap<T>(items: T[], a: number, b: number) {
  const copy = [...items];
  [copy[a], copy[b]] = [copy[b], copy[a]];
  return copy;
}

export function applyPlanEdit(modules: PlanModule[], edit: PlanEdit): PlanEditResult {
  if (edit.op === "moveModule") {
    const m = modules.findIndex((module) => module._key === edit.moduleKey);
    if (m < 0) return { error: "not_found" };
    const target = edit.direction === "up" ? m - 1 : m + 1;
    if (target < 0 || target >= modules.length) return { error: "at_edge" };
    return { modules: swap(modules, m, target) };
  }

  const at = locate(modules, edit.lessonKey);
  if (!at) return { error: "not_found" };
  const { m, l } = at;
  const lessons = modules[m].lessons;
  const withLessons = (next: PlanLesson[]) =>
    modules.map((module, index) => (index === m ? { ...module, lessons: next } : module));

  if (edit.op === "moveLesson") {
    const target = edit.direction === "up" ? l - 1 : l + 1;
    if (target < 0 || target >= lessons.length) return { error: "at_edge" };
    return { modules: withLessons(swap(lessons, l, target)) };
  }

  if (edit.op === "removeLesson") {
    const total = modules.reduce((sum, module) => sum + module.lessons.length, 0);
    if (total <= 1) return { error: "last_lesson" };
    const next = withLessons(lessons.filter((_, index) => index !== l));
    // A module left with no lessons is gone too: an empty heading teaches nothing.
    return { modules: next.filter((module) => module.lessons.length > 0) };
  }

  // swapVideo: the next alternate no other lesson in the plan already plays. The old video moves to the
  // back of the alternates, so swapping again cycles through every candidate and back.
  const lesson = lessons[l];
  const inUse = new Set(modules.flatMap((module) => module.lessons.map((item) => item.videoId)));
  const next = lesson.alternates.find((video) => !inUse.has(video.videoId));
  if (!next) return { error: "no_alternate" };
  const swapped: PlanLesson = {
    ...lesson,
    ...next,
    alternates: [...lesson.alternates.filter((video) => video.videoId !== next.videoId), videoOf(lesson)],
    // Completion and the quiz belonged to the old video.
    completedAt: null,
    quizScore: null,
    quizTotal: null,
    quiz: null,
  };
  return { modules: withLessons(lessons.map((item, index) => (index === l ? swapped : item))) };
}
