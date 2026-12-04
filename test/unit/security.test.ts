import { describe, expect, it, vi } from "vitest";
import { encodeSignatureHeader, SIGNATURE_HEADER_NAME } from "@sanity/webhook";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({ revalidateTag: vi.fn() }));
vi.mock("next/cache", () => ({ revalidateTag: mocks.revalidateTag }));

import { POST as revalidate } from "@/app/api/revalidate/route";
import { gradeQuiz } from "@/lib/quiz/grade";
import { rejectCrossSite } from "@/lib/security/request";

function request(headers: Record<string, string>, method = "POST") {
  return new Request("https://vortex.test/api/x", { method, headers });
}

describe("rejectCrossSite", () => {
  it("allows a same-origin JSON request", () => {
    expect(rejectCrossSite(request({ origin: "https://vortex.test", host: "vortex.test", "content-type": "application/json" }))).toBeNull();
  });

  it("refuses another origin, a missing origin, and a non-JSON body", () => {
    expect(rejectCrossSite(request({ origin: "https://evil.test", host: "vortex.test", "content-type": "application/json" }))?.status).toBe(403);
    expect(rejectCrossSite(request({ host: "vortex.test", "content-type": "application/json" }))?.status).toBe(403);
    expect(rejectCrossSite(request({ origin: "https://vortex.test", host: "vortex.test", "content-type": "text/plain" }))?.status).toBe(415);
  });

  it("lets a bodiless DELETE skip the content-type check", () => {
    expect(rejectCrossSite(request({ origin: "https://vortex.test", host: "vortex.test" }, "DELETE"), { json: false })).toBeNull();
  });
});

describe("POST /api/revalidate", () => {
  const secret = "test-webhook-secret";

  async function signed(body: unknown, key = secret) {
    const text = JSON.stringify(body);
    return new NextRequest("https://vortex.test/api/revalidate", {
      method: "POST",
      headers: { [SIGNATURE_HEADER_NAME]: await encodeSignatureHeader(text, Date.now(), key) },
      body: text,
    });
  }

  it("refuses when no secret is configured", async () => {
    vi.stubEnv("SANITY_REVALIDATE_SECRET", "");
    expect((await revalidate(await signed({ _type: "post" }))).status).toBe(500);
  });

  it("refuses a bad signature and expires nothing", async () => {
    vi.stubEnv("SANITY_REVALIDATE_SECRET", secret);
    mocks.revalidateTag.mockClear();
    expect((await revalidate(await signed({ _type: "post" }, "wrong"))).status).toBe(401);
    expect(mocks.revalidateTag).not.toHaveBeenCalled();
  });

  it("expires the tags for the published type", async () => {
    vi.stubEnv("SANITY_REVALIDATE_SECRET", secret);
    mocks.revalidateTag.mockClear();
    const response = await revalidate(await signed({ _type: "category" }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ revalidated: ["category", "course", "post"] });
    expect(mocks.revalidateTag).toHaveBeenCalledTimes(3);
  }, 15_000);
});

describe("gradeQuiz", () => {
  const questions = [
    { _key: "q1", options: [{ _key: "a", isCorrect: true }, { _key: "b", isCorrect: false }] },
    { _key: "q2", options: [{ _key: "c", isCorrect: false }, { _key: "d", isCorrect: true }] },
  ];

  it("scores only correct options that exist in the quiz", () => {
    expect(gradeQuiz(questions, { q1: "a", q2: "c" })).toEqual({ score: 1, total: 2 });
    expect(gradeQuiz(questions, { q1: "zzz", q2: "d" })).toEqual({ score: 1, total: 2 });
    expect(gradeQuiz(questions, {})).toEqual({ score: 0, total: 2 });
  });
});
