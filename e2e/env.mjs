// The environment the app runs with under end-to-end tests: placeholder credentials, the local mock
// Sanity (`e2e/mock-sanity.mjs`), and no model or YouTube keys, so nothing reaches a paid service.
export const E2E_PORT = Number(process.env.E2E_PORT ?? 3210);
export const E2E_SANITY_PORT = Number(process.env.E2E_SANITY_PORT ?? 4545);

export const e2eEnv = {
  NEXT_PUBLIC_SANITY_PROJECT_ID: "e2e00000",
  NEXT_PUBLIC_SANITY_DATASET: "e2e",
  SANITY_API_READ_TOKEN: "e2e-read-token",
  SANITY_API_WRITE_TOKEN: "e2e-write-token",
  E2E_SANITY_API_HOST: `http://localhost:${E2E_SANITY_PORT}`,
  // A production-format key for a host that does not exist. Production keys skip the development
  // "dev browser" handshake redirect, so with no session cookie Clerk renders signed-out offline.
  NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: "pk_live_Y2xlcmsuZXhhbXBsZS5jb20k",
  CLERK_SECRET_KEY: "sk_live_e2e",
  NEXT_PUBLIC_CLERK_SIGN_IN_URL: "/sign-in",
  NEXT_PUBLIC_CLERK_SIGN_UP_URL: "/sign-up",
  NEXT_TELEMETRY_DISABLED: "1",
};
