import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    // The end-to-end tests start the server as a child process; give them room on a busy machine.
    testTimeout: 20_000,
  },
});
