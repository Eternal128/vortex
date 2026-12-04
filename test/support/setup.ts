import { afterEach, vi } from "vitest";

// Analytics are off in unit tests: no PostHog client, so nothing is sent and nothing warns.
vi.mock("@/lib/posthog-server", () => ({ getPostHogClient: () => null }));

afterEach(() => {
  vi.restoreAllMocks();
});
