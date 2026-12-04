import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSanity } from "../support/fake-sanity";

const sanity = vi.hoisted(() => ({ client: null as unknown as ReturnType<typeof createFakeSanity> }));
vi.mock("@/sanity/lib/write-client", () => ({
  get writeClient() {
    return sanity.client;
  },
}));

import { compareAndSet } from "@/sanity/lib/cas";
import { PLANS_PER_DAY, reservePlanBuild } from "@/lib/plans/quota";
import { hitWindow, searchAllowance, SEARCH_HARD_LIMIT, SEARCH_MODEL_LIMIT } from "@/lib/rate-limit";

beforeEach(() => {
  sanity.client = createFakeSanity();
});

describe("compareAndSet", () => {
  it("applies every one of many parallel increments exactly once", async () => {
    await sanity.client.createIfNotExists({ _id: "counter", n: 0 });
    const read = () => sanity.client.fetch("", { id: "counter" }) as unknown as Promise<{ _rev: string; n: number }>;
    await Promise.all(
      Array.from({ length: 10 }, () =>
        compareAndSet("counter", read, (doc) => ({ patch: (patch) => patch.set({ n: doc.n + 1 }), result: true })),
      ),
    );
    expect(sanity.client.docs.get("counter")?.n).toBe(10);
  });

  it("writes nothing when the change returns no patch", async () => {
    await sanity.client.createIfNotExists({ _id: "doc", n: 1 });
    const rev = sanity.client.docs.get("doc")?._rev;
    const result = await compareAndSet(
      "doc",
      () => sanity.client.fetch("", { id: "doc" }) as Promise<{ _rev: string }>,
      () => ({ patch: null, result: "unchanged" }),
    );
    expect(result).toBe("unchanged");
    expect(sanity.client.docs.get("doc")?._rev).toBe(rev);
  });

  it("rethrows errors that are not revision conflicts", async () => {
    await expect(
      compareAndSet("missing", async () => ({ _rev: "x" }), () => ({ patch: (patch) => patch.set({ a: 1 }), result: true })),
    ).rejects.toThrow("not found");
  });
});

describe("plan build quota", () => {
  it(`admits exactly ${PLANS_PER_DAY} of 7 parallel builds`, async () => {
    const results = await Promise.all(Array.from({ length: 7 }, () => reservePlanBuild("user_1")));
    expect(results.filter(Boolean)).toHaveLength(PLANS_PER_DAY);
  });

  it("forgets builds older than 24 hours", async () => {
    const old = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
    await sanity.client.createIfNotExists({ _id: "planQuota.user_2", admitted: Array(PLANS_PER_DAY).fill(old) });
    expect(await reservePlanBuild("user_2")).toBe(true);
  });
});

describe("rate limits", () => {
  it("counts hits in a sliding window and refuses past the maximum", async () => {
    const first = await hitWindow("test", "abc", 2, 60_000);
    const second = await hitWindow("test", "abc", 2, 60_000);
    const third = await hitWindow("test", "abc", 2, 60_000);
    expect([first.admitted, second.admitted, third.admitted]).toEqual([true, true, false]);
    expect(third.retryAfterSeconds).toBeGreaterThan(0);
  });

  it("keeps a count per identity", async () => {
    await hitWindow("test", "a", 1, 60_000);
    expect((await hitWindow("test", "b", 1, 60_000)).admitted).toBe(true);
  });

  it("moves a signed-out searcher to keyword-only after the model budget, then refuses", async () => {
    const tiers: string[] = [];
    for (let i = 0; i < SEARCH_HARD_LIMIT + 1; i += 1) tiers.push((await searchAllowance("ip", false)).tier);
    expect(tiers.slice(0, SEARCH_MODEL_LIMIT.signedOut).every((tier) => tier === "model")).toBe(true);
    expect(tiers[SEARCH_MODEL_LIMIT.signedOut]).toBe("keyword");
    expect(tiers[SEARCH_HARD_LIMIT - 1]).toBe("keyword");
    expect(tiers[SEARCH_HARD_LIMIT]).toBe("refused");
  }, 20_000);

  it("gives signed-in learners the larger model budget", async () => {
    let lastModel = 0;
    for (let i = 1; i <= SEARCH_MODEL_LIMIT.signedIn + 1; i += 1) {
      if ((await searchAllowance("user", true)).tier === "model") lastModel = i;
    }
    expect(lastModel).toBe(SEARCH_MODEL_LIMIT.signedIn);
  });

  it("fails safe to keyword-only when the counter is unreachable", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    sanity.client.createIfNotExists = async () => {
      throw new Error("Sanity is down");
    };
    expect(await searchAllowance("ip", false)).toEqual({ tier: "keyword" });
  });
});
