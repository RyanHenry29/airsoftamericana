// language: TS, file: apps/admin/vitest.config.ts, target: Vitest admin unit tests
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    exclude: ["node_modules", ".next"],
    environment: "node",
    globals: false,
  },
});
