import path from "node:path";
import { pathToFileURL } from "node:url";
import { test, type Page } from "@playwright/test";

import { conceptForFinding } from "@aee/playwright";

import { labCases, RUNS_PER_CASE, type PageRun } from "../scripts/eval-score.mjs";
import { contract, readerWalk, runOnLabPage } from "./test-lab-helpers";

// `npm run eval` (step 11.3): runs `aee run` on every lab page, the way the lab tests do, a few
// times each, and records what each run reported for each check family. The eval reporter
// (tests/eval-reporter.ts) scores the cases from these records; nothing here decides an outcome.
// No model is asked: `runOnLabPage` uses the stub unless a test passes one.

const site = pathToFileURL(path.resolve("site") + path.sep).href;
const cases = labCases(contract);
const titles = new Map<string, string>([
  [contract.pages.fixed.url, contract.pages.fixed.title],
  ...contract.issues.map(
    (issue) => [cases.find(({ issueId }) => issueId === issue.id)!.page, issue.title] as const
  )
]);

/** For each found selector, which of the page's expected elements it is, on the page as loaded. */
async function expectedElementsAt(page: Page, selectors: string[], expected: string[]) {
  return page.evaluate(
    ([found, elements]) => {
      const resolve = (selector: string) => {
        try {
          return document.querySelector(selector);
        } catch {
          // A judge's selector the DOM cannot parse points at no element.
          return null;
        }
      };
      return found.map((selector) => {
        const element = resolve(selector);
        return elements.filter((candidate) => element !== null && resolve(candidate) === element);
      });
    },
    [selectors, expected] as const
  );
}

for (const [url, title] of titles) {
  const expected = [
    ...new Set(
      cases.flatMap(({ page, expected }) =>
        page === url && expected.element ? [expected.element] : []
      )
    )
  ];
  for (let run = 1; run <= RUNS_PER_CASE; run += 1) {
    test(`${url}, run ${run} of ${RUNS_PER_CASE}`, async ({ browser, page }, testInfo) => {
      let pageRun: PageRun;
      try {
        const { report } = await runOnLabPage(
          browser,
          { title, url },
          ["focus", "hover", "activate-page-controls"],
          testInfo,
          { readerCommands: readerWalk }
        );
        const instances = report.synthesis.findings.flatMap(({ ruleId, instances }) =>
          instances.map(({ selector }) => ({ ruleId, selector }))
        );
        await page.goto(new URL(url, site).href);
        const matches = await expectedElementsAt(
          page,
          instances.map(({ selector }) => selector),
          expected
        );
        pageRun = {
          page: url,
          run,
          ...(report.completeness.status === "complete"
            ? {}
            : { infrastructureError: "the run's evidence is incomplete" }),
          findings: instances.map(({ ruleId, selector }, index) => ({
            ruleId,
            family: conceptForFinding(ruleId)?.id ?? null,
            selector,
            matches: matches[index] ?? []
          })),
          undecided: report.synthesis.uniqueIncompleteRules.map((ruleId) => ({
            ruleId,
            family: conceptForFinding(ruleId)?.id ?? null
          }))
        };
      } catch (error) {
        pageRun = {
          page: url,
          run,
          infrastructureError: error instanceof Error ? error.message : String(error),
          findings: [],
          undecided: []
        };
      }
      await testInfo.attach("eval-page-run", {
        body: JSON.stringify({ ...pageRun, browserVersion: browser.version() }),
        contentType: "application/json"
      });
      // The eval reports a broken run as unknown, and the run still fails, so the command says so.
      if (pageRun.infrastructureError) throw new Error(pageRun.infrastructureError);
    });
  }
}
