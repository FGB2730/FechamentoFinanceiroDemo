import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    globals: false,
    // This guard runs before any test module is imported, so no suite-level
    // cleanup can connect until an isolated test database is verified.
    globalSetup: ["./tests/testDatabase.globalSetup.ts"],
    // Integration suites share one database and zero/create cash accounts,
    // products and imports that other suites can observe mid-run. Running
    // files in parallel causes nondeterministic cross-suite failures.
    fileParallelism: false,
  },
});
