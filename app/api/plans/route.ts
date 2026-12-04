import { auth } from "@clerk/nextjs/server";
import { after } from "next/server";
import { rejectCrossSite } from "@/lib/security/request";
import { z } from "zod";

import { designPlan, LEVELS, PACES } from "@/lib/plans/design";
import { GOAL_MAX, GOAL_MIN } from "@/lib/plans/limits";
import { PLANS_PER_DAY, reservePlanBuild } from "@/lib/plans/quota";
import { buildPlanVideos, outlineOf } from "@/lib/plans/build";
import { createBuildingPlan } from "@/lib/plans/store";
import { newTraceId } from "@/lib/analytics/llm";

/**
 * The syllabus is designed in the request; the ~12 YouTube lookups and the relevance pick run after
 * the response (`after()`), inside the same budget.
 */
export const maxDuration = 60;

const bodySchema = z.object({
  goal: z.string().trim().min(GOAL_MIN).max(GOAL_MAX),
  level: z.enum(LEVELS),
  pace: z.enum(PACES),
});

/**
 * Test hook for the admission check: with PLAN_BUILD_STUB=1 outside production, an admitted
 * request returns before any model or YouTube call, so the limit can be tested without spending
 * quota. Never honoured in production.
 */
const STUB_BUILDS = process.env.NODE_ENV !== "production" && process.env.PLAN_BUILD_STUB === "1";

/**
 * Starts a learner's plan. The request does the fast, decisive part: it reserves a build slot, then
 * the LLM designs the syllabus (or refuses, which is answered at once). The plan is saved with that
 * syllabus and `status: "building"`, the key comes back immediately, and the videos are found after
 * the response, with progress the plan page shows live (`lib/plans/build.ts`). The learner comes from
 * Clerk, never from the body, and nothing is saved on refusal.
 */
export async function POST(request: Request) {
  const refused = rejectCrossSite(request);
  if (refused) return refused;

  const { userId } = await auth();
  if (!userId) return Response.json({ error: "Sign in to build a plan." }, { status: 401 });

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: `Tell us what you want to learn (${GOAL_MIN}–${GOAL_MAX} characters).` }, { status: 400 });

  if (!(await reservePlanBuild(userId))) {
    return Response.json({ error: `You can build ${PLANS_PER_DAY} plans a day. Try again tomorrow.` }, { status: 429 });
  }
  if (STUB_BUILDS) return Response.json({ admitted: true }, { status: 202 });

  const traceId = newTraceId();
  let outline;
  try {
    outline = await designPlan(parsed.data, { traceId, distinctId: userId });
  } catch {
    return Response.json({ error: "We couldn't design a plan just now. Please try again." }, { status: 502 });
  }
  if (!outline.allowed) {
    return Response.json({ refusal: outline.refusal || "That isn't something we can build a plan for." }, { status: 422 });
  }

  const key = await createBuildingPlan(userId, {
    goal: parsed.data.goal,
    level: parsed.data.level,
    pace: parsed.data.pace,
    title: outline.title,
    summary: outline.summary,
    outline: outlineOf(outline.modules),
  });

  after(() => buildPlanVideos({ userId, key, title: outline.title, modules: outline.modules, traceId }));

  return Response.json({ key }, { status: 201 });
}
