import { auth } from "@clerk/nextjs/server";
import { z } from "zod";

import { captureServerEvent } from "@/lib/analytics/llm";
import { copySharedPlan, SHARE_ID_PATTERN } from "@/lib/plans/share";
import { allowPlanCopy, COPIES_PER_DAY } from "@/lib/rate-limit";
import { rejectCrossSite } from "@/lib/security/request";

const bodySchema = z.object({ shareId: z.string().regex(SHARE_ID_PATTERN) });

/**
 * Saves a copy of a shared plan into the signed-in learner's plans. The copy belongs to the learner
 * (its id is built from their own Clerk id), starts with no progress, and costs no model or YouTube
 * quota, so its only limit is a daily count against abuse.
 */
export async function POST(request: Request) {
  const refused = rejectCrossSite(request);
  if (refused) return refused;

  const { userId } = await auth();
  if (!userId) return Response.json({ error: "Sign in to save a copy." }, { status: 401 });

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Invalid request" }, { status: 400 });

  const window = await allowPlanCopy(userId);
  if (!window.admitted) {
    return Response.json(
      { error: `You can save ${COPIES_PER_DAY} copies a day. Try again tomorrow.` },
      { status: 429, headers: { "Retry-After": String(window.retryAfterSeconds) } },
    );
  }

  const key = await copySharedPlan(userId, parsed.data.shareId);
  if (!key) return Response.json({ error: "This plan is no longer shared." }, { status: 404 });

  captureServerEvent("plan_copied", userId, {});
  return Response.json({ key }, { status: 201 });
}
