import "server-only";

/**
 * End-to-end tests point the server's Sanity clients at a local mock (`e2e/mock-sanity.mjs`) through
 * `E2E_SANITY_API_HOST`. Only a loopback address is honoured, so the variable can never redirect
 * real reads or writes (or the tokens they carry) to another host. Unset in every real deployment.
 */
export function e2eApiHost(): { apiHost: string; useProjectHostname: false } | null {
  const value = process.env.E2E_SANITY_API_HOST;
  if (!value) return null;
  try {
    const url = new URL(value);
    const loopback = url.hostname === "localhost" || url.hostname === "127.0.0.1";
    if (!loopback || (url.protocol !== "http:" && url.protocol !== "https:")) return null;
    return { apiHost: url.origin, useProjectHostname: false };
  } catch {
    return null;
  }
}
