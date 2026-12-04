import type { PlanLesson, PlanModule } from "@/lib/plans/store";
import type { PlanVideo } from "@/lib/plans/youtube";

export function video(id: string, overrides: Partial<PlanVideo> = {}): PlanVideo {
  return {
    videoId: id,
    videoUrl: `https://www.youtube.com/watch?v=${id}`,
    videoTitle: `Video ${id}`,
    channel: `Channel ${id}`,
    durationSeconds: 600,
    thumbnailUrl: null,
    ...overrides,
  };
}

export function lesson(key: string, videoId: string, alternates: string[] = []): PlanLesson {
  return {
    _key: key,
    title: `Lesson ${key}`,
    objective: `Learn ${key}`,
    ...video(videoId),
    alternates: alternates.map((id) => video(id)),
    completedAt: null,
    quizScore: null,
    quizTotal: null,
    quiz: null,
  };
}

export function plan(...modules: PlanLesson[][]): PlanModule[] {
  return modules.map((lessons, m) => ({ _key: `m${m}`, title: `Module ${m}`, lessons }));
}
