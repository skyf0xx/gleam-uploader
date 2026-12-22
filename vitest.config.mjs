import { defineConfig } from "vitest/config";

// Process tests start a Lua engine per simulator: give them room.
export default defineConfig({
  test: { include: ["process/test/**/*.test.js", "src/**/*.test.{js,jsx}"], testTimeout: 20_000 },
});
