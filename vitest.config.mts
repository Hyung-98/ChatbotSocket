import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: {
    alias: { "@": path.resolve(__dirname) },
  },
  test: {
    include: ["tests/unit/**/*.test.ts"],
    environment: "node",
    // Modules that read env at load time are re-imported per test with vi.resetModules().
    restoreMocks: true,
    unstubEnvs: true,
  },
});
