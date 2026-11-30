import { defineConfig } from "@playwright/test";

// `npm run eval`: runs `aee run` on every test-lab page a few times and scores each check family
// on the lab's known answers (step 11.3, ADR 0006). It needs no model. The eval reporter writes
// the results to aee-output/eval/ once every run has finished.
export default defineConfig({
  testDir: "./tests",
  testMatch: "*.eval.ts",
  outputDir: "test-results/eval",
  fullyParallel: true,
  reporter: [["list"], ["./tests/eval-reporter.ts"]],
  use: {
    headless: true
  }
});
