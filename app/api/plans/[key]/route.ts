import { auth } from "@clerk/nextjs/server";
import { z } from "zod";

import { applyPlanEdit, type PlanEditError } from "@/lib/plans/edit";
import { changePlanModules, deletePlan, getPlan } from "@/lib/plans/store";
import { rejectCrossSite } from "@/lib/security/request";

/**
 * The plan's build status, polled by the plan page while its videos are being found. Owner-only:
 * the plan id contains the signed-in learner's id.
 */
export async function GET(_request: Request, { params }: RouteContext<"/api/plans/[key]">) {
  const { userId } = await auth();
  if (!userId) return Response.json({ error: "Sign in required" }, { status: 401 });
  const { key } = await params;
  const plan = await getPlan(userId, key);
  if (!plan) return Response.json({ error: "Not found" }, { status: 404 });
  return Response.json({ status: plan.status, build: plan.build }, { headers: { "Cache-Control": "no-store" } });
}

const key = z.string().max(20);
const direction = z.enum(["up", "down"]);

const editSchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("swapVideo"), lessonKey: key }),
  z.object({ op: z.literal("removeLesson"), lessonKey: key }),
  z.object({ op: z.literal("moveLesson"), lessonKey: key, direction }),
  z.object({ op: z.literal("moveModule"), moduleKey: key, direction }),
]);

const EDIT_ERRORS: Record<PlanEditError, { status: number; error: string }> = {
  not_found: { status: 404, error: "That lesson isn't in this plan any more." },
  no_alternate: { status: 409, error: "There's no other video for this lesson." },
  last_lesson: { status: 409, error: "A plan needs at least one lesson." },
  at_edge: { status: 409, error: "It can't move any further." },
};

/** Edits a ready plan: swap a lesson's video, remove a lesson, or move a lesson or module. */
export async function PATCH(request: Request, { params }: RouteContext<"/api/plans/[key]">) {
  const refused = rejectCrossSite(request);
  if (refused) return refused;

  const { userId } = await auth();
  if (!userId) return Response.json({ error: "Sign in required" }, { status: 401 });

  const parsed = editSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Invalid edit" }, { status: 400 });

  const { key: planKey } = await params;
  const outcome = await changePlanModules(userId, planKey, (modules) => {
    const result = applyPlanEdit(modules, parsed.data);
    return "error" in result ? { modules: null, result: result.error } : { modules: result.modules, result: "saved" as const };
  });

  if (outcome === null) return Response.json({ error: "Not found" }, { status: 404 });
  if (outcome !== "saved") {
    const { status, error } = EDIT_ERRORS[outcome];
    return Response.json({ error }, { status });
  }
  return Response.json({ saved: true });
}

/** Deletes one of the signed-in learner's own plans. */
export async function DELETE(request: Request, { params }: RouteContext<"/api/plans/[key]">) {
  const refused = rejectCrossSite(request, { json: false });
  if (refused) return refused;

  const { userId } = await auth();
  if (!userId) return Response.json({ error: "Sign in required" }, { status: 401 });
  const { key: planKey } = await params;
  if (!(await getPlan(userId, planKey))) return Response.json({ error: "Not found" }, { status: 404 });
  await deletePlan(userId, planKey);
  return new Response(null, { status: 204 });
}
