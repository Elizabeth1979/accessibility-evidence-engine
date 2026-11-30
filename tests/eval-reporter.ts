import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Reporter, TestCase, TestResult } from "@playwright/test/reporter";

import { remediationRegistry } from "@aee/schemas";

import {
  evalMarkdown,
  labCases,
  RUNS_PER_CASE,
  scoreEval,
  type PageRun
} from "../scripts/eval-score.mjs";
import { loadTestLabContract } from "../scripts/test-lab-contract.mjs";

/** Where `npm run eval` writes its results, beside `aee run`'s own output. */
const OUTPUT_DIR = path.resolve("aee-output", "eval");

/**
 * Collects every page run the eval's tests attach, from every worker, and scores them once all
 * have finished: Playwright's reporter is the one place that sees every test's result.
 */
export default class EvalReporter implements Reporter {
  private readonly pageRuns: PageRun[] = [];
  private readonly browsers = new Set<string>();

  onTestEnd(_test: TestCase, result: TestResult): void {
    for (const { name, body } of result.attachments) {
      if (name !== "eval-page-run" || !body) continue;
      const { browserVersion, ...pageRun } = JSON.parse(body.toString("utf8")) as PageRun & {
        browserVersion: string;
      };
      this.pageRuns.push(pageRun);
      this.browsers.add(browserVersion);
    }
  }

  async onEnd(): Promise<void> {
    // Listing the tests, or a run stopped before any page finished, has nothing to score.
    if (this.pageRuns.length === 0) {
      console.log("\nNo eval run finished, so no eval was written.");
      return;
    }
    const meta = {
      generatedAt: new Date().toISOString(),
      aee: await packageVersion("package.json"),
      axeCore: await packageVersion("node_modules/axe-core/package.json"),
      playwright: await packageVersion("node_modules/@playwright/test/package.json"),
      browsers: [...this.browsers].sort(),
      node: process.version
    };
    const result = scoreEval({
      families: remediationRegistry.entries.map(({ id, title }) => ({ id, title })),
      cases: labCases(loadTestLabContract()),
      pageRuns: this.pageRuns.sort((a, b) => a.page.localeCompare(b.page) || a.run - b.run),
      runsPerCase: RUNS_PER_CASE
    });
    await mkdir(OUTPUT_DIR, { recursive: true });
    const json = path.join(OUTPUT_DIR, "eval.json");
    const markdown = path.join(OUTPUT_DIR, "eval.md");
    await writeFile(json, `${JSON.stringify({ meta, ...result }, null, 2)}\n`);
    await writeFile(markdown, evalMarkdown(result, meta));
    console.log(`\nEval of ${result.cases.length} cases written to:\n  ${json}\n  ${markdown}`);
  }
}

async function packageVersion(file: string): Promise<string> {
  return (JSON.parse(await readFile(path.resolve(file), "utf8")) as { version: string }).version;
}
