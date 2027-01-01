import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type {
  FullConfig,
  FullResult,
  Reporter,
  TestCase,
  TestResult
} from "@playwright/test/reporter";

import { remediationRegistry } from "@aee/schemas";

import {
  baselineOf,
  compareWithBaseline,
  comparisonAnnotations,
  comparisonMarkdown,
  unfinishedCases,
  type Baseline
} from "../scripts/eval-baseline.mjs";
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
/** What every case answers today (step 11.4), committed beside Playwright's own snapshots. */
const BASELINE = path.resolve("tests", "__snapshots__", "lab-eval.baseline.json");

/**
 * Collects every page run the eval's tests attach, from every worker, and scores them once all
 * have finished: Playwright's reporter is the one place that sees every test's result. Then it
 * compares every case with the committed baseline, and fails the run when an answer changed. The
 * baseline is a snapshot, so Playwright's own `--update-snapshots` accepts the new answers.
 */
export default class EvalReporter implements Reporter {
  private readonly pageRuns: PageRun[] = [];
  private readonly browsers = new Set<string>();
  private updateBaseline = false;

  onBegin({ updateSnapshots }: FullConfig): void {
    this.updateBaseline = updateSnapshots === "all" || updateSnapshots === "changed";
  }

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

  async onEnd(): Promise<{ status?: FullResult["status"] } | undefined> {
    // Listing the tests, or a run stopped before any page finished, has nothing to score.
    if (this.pageRuns.length === 0) {
      console.log("\nNo eval run finished, so no eval was written.");
      return undefined;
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

    const changes = compareWithBaseline(await readBaseline(), result);
    // A run that did not finish says nothing about the checks, so its answers are never accepted.
    const finished = unfinishedCases(result).length === 0;
    const accepted = finished && changes.length > 0 && this.updateBaseline;
    if (accepted) {
      await writeFile(BASELINE, `${JSON.stringify(baselineOf(result), null, 2)}\n`);
    }
    const comparison = comparisonMarkdown(changes, result, { accepted });
    await writeFile(path.join(OUTPUT_DIR, "comparison.md"), comparison);
    console.log(`\n${comparison}`);
    if (finished && (changes.length === 0 || accepted)) return undefined;
    if (process.env.GITHUB_ACTIONS) process.stdout.write(comparisonAnnotations(changes));
    return { status: "failed" };
  }
}

/** The committed baseline; none yet is an empty one, so every case shows as new. */
async function readBaseline(): Promise<Baseline> {
  if (!existsSync(BASELINE)) return { cases: [], unattributed: [] };
  return JSON.parse(await readFile(BASELINE, "utf8")) as Baseline;
}

async function packageVersion(file: string): Promise<string> {
  return (JSON.parse(await readFile(path.resolve(file), "utf8")) as { version: string }).version;
}
