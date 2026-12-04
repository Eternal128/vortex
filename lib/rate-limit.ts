import "server-only";

import { createHash, createHmac } from "node:crypto";

import { compareAndSet } from "@/sanity/lib/cas";
import { writeClient } from "@/sanity/lib/write-client";

/**
 * Sliding-window counters kept in the dataset, so a limit holds across serverless instances without a
 * new vendor. Same shape as the plan quota: one private document per (scope, identity), holding the
 * timestamps of recent admitted requests, updated with compare-and-set so parallel requests each
 * count once.
 */

export interface WindowResult {
  /** False when the request is over `max` and was not recorded. */
  admitted: boolean;
  /** Requests in the window including this one (when admitted). */
  count: number;
  /** Seconds until the oldest request in the window expires; 0 when admitted. */
  retryAfterSeconds: number;
}

/** Sanity ids allow letters, digits, `.`, `_` and `-`; scopes are ours, identities are hashed. */
function counterId(scope: string, identity: string) {
  return `rateLimit.${scope}.${identity}`;
}

/**
 * Records one request for `identity` in `scope` if fewer than `max` happened in the last `windowMs`.
 * The timestamps array is pruned on every write, so it never grows past `max`.
 */
export async function hitWindow(scope: string, identity: string, max: number, windowMs: number): Promise<WindowResult> {
  const id = counterId(scope, identity);
  await writeClient.createIfNotExists({ _id: id, _type: "rateLimit", scope, hits: [] });

  return compareAndSet<{ _rev: string; hits: string[] | null }, WindowResult>(
    id,
    () => writeClient.fetch<{ _rev: string; hits: string[] | null } | null>(`*[_id == $id][0]{_rev, hits}`, { id }, { cache: "no-store" }),
    (doc) => {
      const now = Date.now();
      const recent = (doc.hits ?? []).filter((at) => now - Date.parse(at) < windowMs);
      if (recent.length >= max) {
        const oldest = Math.min(...recent.map((at) => Date.parse(at)));
        return {
          patch: null,
          result: { admitted: false, count: recent.length, retryAfterSeconds: Math.max(1, Math.ceil((oldest + windowMs - now) / 1000)) },
        };
      }
      const hits = [...recent, new Date(now).toISOString()];
      return { patch: (patch) => patch.set({ hits }), result: { admitted: true, count: hits.length, retryAfterSeconds: 0 } };
    },
  );
}

/**
 * The key identities are hashed with. Derived from the server's write token, which is already a
 * server-only secret, so no raw IP or user id is ever stored and the hash cannot be reversed by
 * enumerating the IPv4 space.
 */
function hashKey() {
  const secret = process.env.SANITY_API_WRITE_TOKEN ?? "";
  return createHash("sha256").update(`vortex-rate-limit:${secret}`).digest();
}

/**
 * Who a request counts against: the signed-in learner, else the client IP. On Vercel the first
 * `x-forwarded-for` hop is the client address the platform saw; `x-real-ip` is the fallback.
 */
export function requestIdentity(request: Request, userId: string | null): string {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const raw = userId ? `user:${userId}` : `ip:${forwarded || request.headers.get("x-real-ip") || "unknown"}`;
  return createHmac("sha256", hashKey()).update(raw).digest("hex").slice(0, 32);
}

const HOUR_MS = 60 * 60 * 1000;

/** Searches an hour that may use the LLM; after this, search answers from the keyword pass only. */
export const SEARCH_MODEL_LIMIT = { signedOut: 20, signedIn: 40 } as const;
/** Searches an hour before the route refuses outright. */
export const SEARCH_HARD_LIMIT = 120;

export type SearchAllowance =
  | { tier: "model" }
  | { tier: "keyword" }
  | { tier: "refused"; retryAfterSeconds: number };

/**
 * The search route's two tiers. Fails safe: if the counter itself cannot be reached, search carries
 * on, but without the model, so an outage of the limiter can never become an unmetered LLM bill.
 */
export async function searchAllowance(identity: string, signedIn: boolean): Promise<SearchAllowance> {
  try {
    const window = await hitWindow("search", identity, SEARCH_HARD_LIMIT, HOUR_MS);
    if (!window.admitted) return { tier: "refused", retryAfterSeconds: window.retryAfterSeconds };
    const modelLimit = signedIn ? SEARCH_MODEL_LIMIT.signedIn : SEARCH_MODEL_LIMIT.signedOut;
    return window.count > modelLimit ? { tier: "keyword" } : { tier: "model" };
  } catch (error) {
    console.error("[rate-limit] search counter unavailable; keyword-only", error);
    return { tier: "keyword" };
  }
}

/** Plan copies a learner may save in 24 hours. Copies cost no model or YouTube quota. */
export const COPIES_PER_DAY = 10;

export async function allowPlanCopy(userId: string): Promise<WindowResult> {
  return hitWindow("plancopy", createHmac("sha256", hashKey()).update(`user:${userId}`).digest("hex").slice(0, 32), COPIES_PER_DAY, 24 * HOUR_MS);
}
