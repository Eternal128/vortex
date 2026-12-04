import { auth } from "@clerk/nextjs/server";
import { z } from "zod";

import { captureServerEvent } from "@/lib/analytics/llm";
import { setPlanSharing, sharedPlanHref } from "@/lib/plans/share";
import { rejectCrossSite } from "@/lib/security/request";

const bodySchema = z.object({ shared: z.boolean() });

/** Turns the public read-only link to the learner's own ready plan on or off. */
export async function POST(request: Request, { params }: RouteContext<"/api/plans/[key]/share">) {
  const refused = rejectCrossSite(request);
  if (refused) return refused;

  const { userId } = await auth();
  if (!userId) return Response.json({ error: "Sign in required" }, { status: 401 });

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Invalid request" }, { status: 400 });

  const { key } = await params;
  const result = await setPlanSharing(userId, key, parsed.data.shared);
  if (!result) return Response.json({ error: "Not found" }, { status: 404 });

  captureServerEvent(result.shared ? "plan_shared" : "plan_unshared", userId, {});
  return Response.json({
    shared: result.shared,
    path: result.shared && result.shareId ? sharedPlanHref(result.shareId) : null,
  });
}
