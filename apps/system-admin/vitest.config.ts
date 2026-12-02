import { defineConfig } from "vitest/config";

export default defineConfig({
  // Next.js preserves JSX for its own compiler; Vite 8 tests must transform it.
  oxc: { jsx: { runtime: "automatic" } },
  test: {
    environment: "node",
    include: ["app/**/*.test.ts", "app/**/*.test.tsx"],
  },
});
