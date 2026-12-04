import type { Instrumentation } from "next";

/**
 * Server errors go to PostHog's error tracking, next to the client errors `instrumentation-client.ts`
 * already captures. Only where it happened travels with the error — the route, the kind of request,
 * the digest — never headers, cookies or bodies, which can carry sessions and learner text.
 */
export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  try {
    const { getPostHogClient } = await import("./lib/posthog-server");
    const posthog = getPostHogClient();
    if (!posthog) return;
    const digest = typeof error === "object" && error !== null && "digest" in error ? String(error.digest) : undefined;
    posthog.captureException(error, "vortex-server", {
      $process_person_profile: false,
      route_path: context.routePath,
      route_type: context.routeType,
      router_kind: context.routerKind,
      method: request.method,
      digest,
    });
    await posthog.flush();
  } catch {
    // Reporting must never become a second failure.
  }
};
