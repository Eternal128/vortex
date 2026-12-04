import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ sanityFetch: vi.fn() }));
vi.mock("@/sanity/lib/fetch", () => ({ sanityFetch: mocks.sanityFetch, CACHE_TAGS: { lesson: "lesson", course: "course" } }));

import { groundHits } from "@/lib/search/ground";
import { mergeHits, queryTerms, type KeywordHit } from "@/lib/search/keyword";
import type { ModelHit } from "@/lib/search/types";

const hit = (lessonId: string, rank: number, extra: Partial<ModelHit> = {}): ModelHit => ({
  lessonId,
  kind: "lesson",
  reason: `why ${lessonId}`,
  rank,
  startSeconds: null,
  momentLabel: null,
  ...extra,
});

describe("queryTerms", () => {
  it("drops stopwords and punctuation, dedupes, and caps at six terms", () => {
    expect(queryTerms("How does caching work in the App Router?")).toEqual(["caching", "work", "app", "router"]);
    expect(queryTerms("react react React")).toEqual(["react"]);
    expect(queryTerms("alpha beta gamma delta epsilon zeta eta theta")).toHaveLength(6);
  });

  it("keeps tokens like c++ and next.js", () => {
    expect(queryTerms("learn c++ and next.js.")).toEqual(["learn", "c++", "next.js"]);
  });
});

describe("mergeHits", () => {
  it("ranks agreement first, then strong keyword hits, then the rest, with fresh ranks", () => {
    const model = [hit("model-only", 1), hit("both", 2)];
    const keyword: KeywordHit[] = [
      { ...hit("weak", 1), strong: false },
      { ...hit("strong", 2), strong: true },
      { ...hit("both", 3, { kind: "video", startSeconds: 90, momentLabel: "Caching" }), strong: true },
    ];
    const merged = mergeHits(model, keyword);
    expect(merged.map((item) => item.lessonId)).toEqual(["both", "strong", "model-only", "weak"]);
    expect(merged.map((item) => item.rank)).toEqual([1, 2, 3, 4]);
    // A lesson both passes found gains the keyword pass's chapter moment.
    expect(merged[0]).toMatchObject({ kind: "video", startSeconds: 90, momentLabel: "Caching" });
  });
});

describe("groundHits", () => {
  const course = {
    title: "Next.js",
    slug: "nextjs",
    iconRef: null,
    modules: [{ _key: "m0", title: "Caching", lessonIds: ["l1", "l2"] }],
  };
  const lesson = (id: string, extra: Record<string, unknown> = {}) => ({
    _id: id,
    _createdAt: "2026-01-01",
    title: `Lesson ${id}`,
    slug: id,
    duration: 300,
    freePreview: false,
    keyPoints: [],
    thumbnailRef: null,
    course,
    ...extra,
  });

  beforeEach(() => {
    mocks.sanityFetch.mockReset().mockResolvedValue([lesson("l1"), lesson("l2", { duration: 100 })]);
  });

  it("builds every card from the dataset and drops ids that do not resolve", async () => {
    const results = await groundHits([hit("l2", 1, { reason: "x" }), hit("invented", 2), hit("l1", 3)], "relevance");
    expect(results.map((result) => result.lessonId)).toEqual(["l2", "l1"]);
    expect(results[0]).toMatchObject({ lessonTitle: "Lesson l2", courseTitle: "Next.js", label: "1.2", href: "/lessons/l2" });
  });

  it("keeps a video moment only with a real start second", async () => {
    const results = await groundHits(
      [hit("l1", 1, { kind: "video", startSeconds: 42 }), hit("l2", 2, { kind: "video", startSeconds: null })],
      "relevance",
    );
    expect(results[0]).toMatchObject({ kind: "video", startSeconds: 42, href: "/lessons/l1?t=42" });
    expect(results[1].kind).toBe("lesson");
  });

  it("collapses duplicate hits on one lesson to the best-ranked", async () => {
    const results = await groundHits([hit("l1", 2, { reason: "second" }), hit("l1", 1, { reason: "first" })], "relevance");
    expect(results).toHaveLength(1);
    expect(results[0].reason).toBe("first");
  });

  it("sorts by duration on request", async () => {
    const results = await groundHits([hit("l1", 1), hit("l2", 2)], "duration");
    expect(results.map((result) => result.lessonId)).toEqual(["l2", "l1"]);
  });
});
