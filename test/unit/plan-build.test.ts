import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSanity } from "../support/fake-sanity";
import { video } from "../support/plan-fixtures";

const mocks = vi.hoisted(() => ({
  client: null as unknown as ReturnType<typeof createFakeSanity>,
  candidates: vi.fn(),
  pick: vi.fn(),
}));
vi.mock("@/sanity/lib/write-client", () => ({
  get writeClient() {
    return mocks.client;
  },
}));
vi.mock("@/lib/plans/youtube", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/plans/youtube")>()),
  videoCandidates: mocks.candidates,
}));
vi.mock("@/lib/plans/pick", () => ({ pickVideos: mocks.pick }));

import { BUILD_ERRORS, buildPlanVideos, outlineOf } from "@/lib/plans/build";
import { createBuildingPlan, normalizePlan, planId, STALE_BUILD_ERROR } from "@/lib/plans/store";
import { YouTubeQuotaError } from "@/lib/plans/youtube";

const modules = [
  { title: "Basics", lessons: ["a", "b", "c", "d"].map((id) => ({ title: `Lesson ${id}`, objective: `Learn ${id}`, query: `query ${id}` })) },
  { title: "Next", lessons: ["e", "f", "g"].map((id) => ({ title: `Lesson ${id}`, objective: `Learn ${id}`, query: `query ${id}` })) },
];

async function startPlan() {
  const key = await createBuildingPlan("user_1", {
    goal: "goal",
    level: "new",
    pace: "30",
    title: "Plan",
    summary: "Summary",
    outline: outlineOf(modules),
  });
  return { key, id: planId("user_1", key) };
}

beforeEach(() => {
  mocks.client = createFakeSanity();
  mocks.candidates.mockReset().mockImplementation(async (query: string) => [video(`${query}-1`), video(`${query}-2`)]);
  mocks.pick.mockReset().mockImplementation(async (_title: string, _lessons: unknown[], candidates: ReturnType<typeof video>[][]) =>
    candidates.map((list) => ({ video: list[0], alternates: list.slice(1) })),
  );
});

describe("buildPlanVideos", () => {
  it("starts with the syllabus as building, then fills videos and alternates and marks the plan ready", async () => {
    const { key, id } = await startPlan();
    expect(mocks.client.docs.get(id)).toMatchObject({ status: "building", buildDone: 0, buildTotal: 7 });

    expect(await buildPlanVideos({ userId: "user_1", key, title: "Plan", modules })).toBe("ready");
    const doc = mocks.client.docs.get(id)!;
    expect(doc).toMatchObject({ status: "ready", buildDone: 7, buildError: null });
    expect(doc.outline).toBeUndefined();
    const lessons = (doc.modules as { lessons: { _key: string; videoId: string; alternates: { _key: string }[] }[] }[]).flatMap((m) => m.lessons);
    expect(lessons.map((lesson) => lesson._key)).toEqual(["0-0", "0-1", "0-2", "0-3", "1-0", "1-1", "1-2"]);
    expect(lessons[0].videoId).toBe("query a-1");
    expect(lessons[0].alternates.map((alt) => alt._key)).toEqual(["query a-2"]);
  });

  it("fails with a fixed message when too few lessons get a video", async () => {
    const { key, id } = await startPlan();
    mocks.pick.mockImplementation(async (_t: string, lessons: unknown[]) =>
      lessons.map((_, i) => ({ video: i < 3 ? video(`v${i}`) : null, alternates: [] })),
    );
    expect(await buildPlanVideos({ userId: "user_1", key, title: "Plan", modules })).toBe("failed");
    expect(mocks.client.docs.get(id)).toMatchObject({ status: "failed", buildError: BUILD_ERRORS.notEnough });
  });

  it("fails with the quota message when YouTube's quota runs out", async () => {
    const { key, id } = await startPlan();
    mocks.candidates.mockRejectedValue(new YouTubeQuotaError("quota"));
    expect(await buildPlanVideos({ userId: "user_1", key, title: "Plan", modules })).toBe("failed");
    expect(mocks.client.docs.get(id)).toMatchObject({ status: "failed", buildError: BUILD_ERRORS.quota });
  });

  it("treats other YouTube errors as a lesson with no candidates", async () => {
    const { key } = await startPlan();
    mocks.candidates.mockImplementation(async (query: string) => {
      if (query === "query a") throw new Error("network");
      return [video(`${query}-1`)];
    });
    expect(await buildPlanVideos({ userId: "user_1", key, title: "Plan", modules })).toBe("ready");
  });

  it("never leaks an unexpected error's message onto the plan", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { key, id } = await startPlan();
    mocks.pick.mockRejectedValue(new Error("secret provider detail"));
    expect(await buildPlanVideos({ userId: "user_1", key, title: "Plan", modules })).toBe("failed");
    expect(mocks.client.docs.get(id)?.buildError).toBe(BUILD_ERRORS.unexpected);
  });
});

describe("normalizePlan", () => {
  const raw = {
    key: "k", goal: "", level: "new", pace: "30", title: "", summary: "", createdAt: "", outline: [], modules: [], shared: false, shareId: null,
    buildStage: null, buildDone: null, buildTotal: null, buildError: null,
  };

  it("treats a plan without a status as ready", () => {
    expect(normalizePlan({ ...raw, status: null, buildStartedAt: null }).status).toBe("ready");
  });

  it("reports a build that outlived any function as failed", () => {
    const now = Date.parse("2026-01-01T00:10:00Z");
    const stale = normalizePlan({ ...raw, status: "building", buildStartedAt: "2026-01-01T00:00:00Z" }, now);
    expect(stale.status).toBe("failed");
    expect(stale.build.error).toBe(STALE_BUILD_ERROR);
    const fresh = normalizePlan({ ...raw, status: "building", buildStartedAt: "2026-01-01T00:09:30Z" }, now);
    expect(fresh.status).toBe("building");
  });
});
