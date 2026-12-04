import path from "node:path";
import { defineConfig } from "vitest/config";

/**
 * Unit tests run in Node against fakes: no test reaches Sanity, an LLM or YouTube. `server-only`
 * throws outside a React Server bundle, so it is stubbed; the env values only satisfy the modules
 * that assert configuration at import time.
 */
export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(__dirname),
      "server-only": path.resolve(__dirname, "test/support/server-only.ts"),
    },
  },
  test: {
    environment: "node",
    include: ["test/unit/**/*.test.ts"],
    setupFiles: ["test/support/setup.ts"],
    env: {
      NEXT_PUBLIC_SANITY_PROJECT_ID: "test1234",
      NEXT_PUBLIC_SANITY_DATASET: "test",
      SANITY_API_READ_TOKEN: "test-read-token",
      SANITY_API_WRITE_TOKEN: "test-write-token",
      GROQ_API_KEY: "test-groq-key",
      YOUTUBE_API_KEY: "test-youtube-key",
    },
  },
});
