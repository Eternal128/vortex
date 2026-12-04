import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ generateText: vi.fn() }));
vi.mock("ai", async (importOriginal) => ({ ...(await importOriginal<typeof import("ai")>()), generateText: mocks.generateText }));

import { pickVideos } from "@/lib/plans/pick";
import { normalizeQuery, videoCandidates, YouTubeQuotaError } from "@/lib/plans/youtube";
import { video } from "../support/plan-fixtures";

type Item = { id: string; seconds: number; live?: string; privacy?: string; language?: string; embeddable?: boolean };

function stubYouTube(items: Item[]) {
  const fetchMock = vi.fn(async (input: string | URL) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/search")) {
      return Response.json({ items: items.map((item) => ({ id: { videoId: item.id } })) });
    }
    return Response.json({
      items: items.map((item) => ({
        id: item.id,
        snippet: { title: `T ${item.id}`, channelTitle: "C", liveBroadcastContent: item.live ?? "none", defaultAudioLanguage: item.language },
        contentDetails: { duration: `PT${Math.floor(item.seconds / 60)}M${item.seconds % 60}S` },
        status: { embeddable: item.embeddable ?? true, privacyStatus: item.privacy ?? "public" },
      })),
    });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("videoCandidates", () => {
  beforeEach(() => vi.unstubAllGlobals());

  it("keeps public, embeddable, English, 3–40 minute videos and drops the rest", async () => {
    stubYouTube([
      { id: "ok", seconds: 600 },
      { id: "short", seconds: 60 },
      { id: "long", seconds: 3 * 3600 },
      { id: "live", seconds: 600, live: "live" },
      { id: "private", seconds: 600, privacy: "unlisted" },
      { id: "french", seconds: 600, language: "fr" },
      { id: "english-us", seconds: 600, language: "en-US" },
      { id: "blocked", seconds: 600, embeddable: false },
    ]);
    const found = await videoCandidates("knife skills");
    expect(found.map((item) => item.videoId)).toEqual(["ok", "english-us"]);
  });

  it("searches with safe search, embeddable only, a normalised query, and a week-long Data Cache", async () => {
    const fetchMock = stubYouTube([{ id: "ok", seconds: 600 }]);
    await videoCandidates("  Knife   SKILLS ");
    const [searchUrl, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit & { next?: { revalidate?: number } }];
    const params = new URL(searchUrl).searchParams;
    expect(params.get("q")).toBe("knife skills");
    expect(params.get("safeSearch")).toBe("strict");
    expect(params.get("videoEmbeddable")).toBe("true");
    expect(init.next?.revalidate).toBe(7 * 24 * 60 * 60);
  });

  it("raises a quota error on a 403 that mentions quota", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("quotaExceeded", { status: 403 })));
    await expect(videoCandidates("anything")).rejects.toBeInstanceOf(YouTubeQuotaError);
  });

  it("normalizeQuery lowercases and collapses whitespace", () => {
    expect(normalizeQuery("  A\tB   c ")).toBe("a b c");
  });
});

describe("pickVideos", () => {
  const lessons = [
    { title: "One", objective: "o" },
    { title: "Two", objective: "t" },
    { title: "Three", objective: "x" },
  ];

  beforeEach(() => mocks.generateText.mockReset());

  it("uses the judged pick, never repeats a video, and returns the rest as alternates", async () => {
    mocks.generateText.mockResolvedValue({ output: { picks: [1, 0, -1] }, usage: {} });
    const result = await pickVideos("Course", lessons, [
      [video("a"), video("shared")],
      [video("shared"), video("b")],
      [video("c")],
    ]);
    expect(result[0].video?.videoId).toBe("shared");
    expect(result[0].alternates.map((item) => item.videoId)).toEqual(["a"]);
    // Lesson two's judged pick is taken already, so it falls to its next unused candidate.
    expect(result[1].video?.videoId).toBe("b");
    expect(result[2]).toEqual({ video: null, alternates: [] });
  });

  it("falls back to search order when the judge fails", async () => {
    mocks.generateText.mockRejectedValue(new Error("model down"));
    const result = await pickVideos("Course", lessons.slice(0, 2), [[video("a"), video("b")], []]);
    expect(result[0].video?.videoId).toBe("a");
    expect(result[1].video).toBeNull();
  });
});
