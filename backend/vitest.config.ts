import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    fileParallelism: false, // two files share one test database
    env: {
      AI_PROVIDER: "fake",
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? "postgres://study:study@localhost:5432/study_test",
      DATA_DIR: "/tmp/study-assistant-test",
    },
  },
});
