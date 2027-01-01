// Scores AEE's checks on the test lab's known answers (step 11.3, ADR 0006). Each lab issue is two
// cases: the bug on its own page, where a correct check fails, and its fixed twin on the fixed
// page, where a correct check passes or has nothing to check. `npm run eval` runs every case a few
// times; this module turns what each run saw into one outcome per case and counts per check family.
// It reads no browser and no judge: observations come in, counts and rates go out. There is no
// score across families, and a family's rates wait until it has enough cases to mean something.
import binomialTest from "@stdlib/stats-binomial-test";

import { issuePageUrl } from "./test-lab-contract.mjs";

/** How many times `npm run eval` runs each page, so a check that answers differently shows. */
export const RUNS_PER_CASE = 3;
/** A family's rates are shown only with at least this many bug cases and this many clean ones. */
export const MIN_CASES_FOR_RATES = 20;
const CONFIDENCE_LEVEL = 0.95;

/**
 * @typedef {"failed" | "no finding" | "unknown"} Outcome What one run saw for a case's family on
 *   its page: a finding, none, or no answer (the run broke, or a check of the family could not
 *   decide). "No finding" is ADR 0005's word: AEE's findings do not yet tell a pass from nothing
 *   to check, and either is right on a clean case.
 * @typedef {{ id: string, issueId: string, family: string, page: string,
 *   expected: { outcome: "failed" | "passed" | "inapplicable", element?: string } }} EvalCase
 * @typedef {{ ruleId: string, family: string | null, selector: string, matches: string[] }} PageFinding
 *   One element a run found, with the expected elements (as the contract writes them) that are the
 *   same element on the page.
 * @typedef {{ ruleId: string, family: string | null }} PageUndecided A rule that could not decide.
 * @typedef {{ page: string, run: number, infrastructureError?: string, findings: PageFinding[],
 *   undecided: PageUndecided[] }} PageRun What one run of `aee run` on one lab page reported.
 */

/** Every case in the lab contract: each issue on its own page, and its fixed twin. */
export function labCases(contract) {
  return contract.issues.flatMap((issue) => [
    {
      id: issue.id,
      issueId: issue.id,
      family: issue.family,
      page: issuePageUrl(contract, issue),
      expected: issue.expected.ownPage
    },
    {
      id: `${issue.id}/fixed`,
      issueId: issue.id,
      family: issue.family,
      page: contract.pages.fixed.url,
      expected: issue.expected.fixedPage
    }
  ]);
}

/**
 * Whether a finding is about a case. A bug case and a case with nothing to check are about their
 * family on the whole page: the bug is found wherever it is reported (whether at the right element
 * is measured on its own), and anything of the family is too much where nothing applies. A case
 * that passes at an element is about that element, as the contract writes it (ACT's outcome is per
 * element), so one stray finding is not counted once for every clean twin on the fixed page.
 */
export function claims(testCase, finding) {
  if (finding.family !== testCase.family) return false;
  return (
    testCase.expected.outcome !== "passed" || finding.matches.includes(testCase.expected.element)
  );
}

/**
 * What one run saw for a case: a finding it claims fails it; with none, a rule of the family that
 * could not decide leaves it unknown, as a broken run does.
 */
export function observeCase(testCase, pageRun) {
  if (pageRun.infrastructureError) {
    return {
      outcome: "unknown",
      reason: `the run did not finish: ${pageRun.infrastructureError}`,
      found: []
    };
  }
  const found = pageRun.findings.filter((finding) => claims(testCase, finding));
  if (found.length > 0) {
    const { element } = testCase.expected;
    return {
      outcome: "failed",
      found: found.map(({ ruleId, selector }) => ({ ruleId, selector })),
      atExpectedElement: element ? found.some(({ matches }) => matches.includes(element)) : null
    };
  }
  const undecided = pageRun.undecided.filter(({ family }) => family === testCase.family);
  if (undecided.length > 0) {
    const rules = [...new Set(undecided.map(({ ruleId }) => ruleId))].join(", ");
    return { outcome: "unknown", reason: `needs review: ${rules} could not decide`, found: [] };
  }
  return { outcome: "no finding", found: [] };
}

/**
 * One outcome for a case from all its runs. Runs that disagree are flaky, and a flaky case has no
 * one answer, so it is unknown: a miss on a bug case, undecided on a clean one (ADR 0006 §2).
 */
export function scoreCase(testCase, observations) {
  const outcomes = observations.map(({ outcome }) => outcome);
  const matches = observations.map(({ atExpectedElement }) => atExpectedElement ?? null);
  const sameOutcome =
    observations.length > 0 && outcomes.every((outcome) => outcome === outcomes[0]);
  const outcome = sameOutcome ? outcomes[0] : "unknown";
  const reason =
    observations.length === 0
      ? "not run"
      : !sameOutcome
        ? `flaky: the runs said ${outcomes.join(", ")}`
        : observations[0].reason;
  const hasBug = testCase.expected.outcome === "failed";
  const result = hasBug
    ? outcome === "failed"
      ? "found"
      : "missed"
    : outcome === "no finding"
      ? "correct"
      : outcome === "failed"
        ? "false alarm"
        : "undecided";
  return {
    id: testCase.id,
    family: testCase.family,
    page: testCase.page,
    expected: testCase.expected,
    runs: outcomes,
    outcome,
    result,
    // The same outcome, at the same element, every run.
    repeatable: sameOutcome && matches.every((match) => match === matches[0]),
    flaky: observations.length > 0 && !sameOutcome,
    // Whether every run found it at its element; null when it was not failed or names no element.
    atExpectedElement:
      outcome === "failed" && testCase.expected.element
        ? matches.every((match) => match === true)
        : null,
    found: uniqueFindings(observations.flatMap(({ found }) => found)),
    ...(reason ? { reason } : {})
  };
}

/** A proportion with its exact (Clopper-Pearson) 95% interval, as R's `binom.test` gives it. */
export function proportion(successes, trials) {
  if (trials === 0) return null;
  const { ci } = binomialTest(successes, trials, { alpha: 1 - CONFIDENCE_LEVEL });
  return { successes, trials, value: successes / trials, interval: [ci[0], ci[1]] };
}

/** The counts for one family from its scored cases, and its rates when it has enough cases. */
export function scoreFamily({ id, title }, scoredCases) {
  const bug = scoredCases.filter(({ expected }) => expected.outcome === "failed");
  const clean = scoredCases.filter(({ expected }) => expected.outcome !== "failed");
  const count = (cases, result) => cases.filter((scored) => scored.result === result).length;
  const found = count(bug, "found");
  const missed = count(bug, "missed");
  const falseAlarms = count(clean, "false alarm");
  const foundCases = bug.filter(({ result }) => result === "found");
  const sufficient = bug.length >= MIN_CASES_FOR_RATES && clean.length >= MIN_CASES_FOR_RATES;
  return {
    id,
    title,
    bugCases: bug.length,
    cleanCases: clean.length,
    found,
    missed,
    missedUndecided: bug.filter(
      ({ result, outcome }) => result === "missed" && outcome === "unknown"
    ).length,
    falseAlarms,
    correct: count(clean, "correct"),
    undecided: count(clean, "undecided"),
    flaky: scoredCases.filter(({ flaky }) => flaky).length,
    elementMatch: {
      matched: foundCases.filter(({ atExpectedElement }) => atExpectedElement === true).length,
      of: foundCases.length
    },
    repeatable: {
      cases: scoredCases.filter(({ repeatable }) => repeatable).length,
      of: scoredCases.length
    },
    sufficient,
    rates: sufficient
      ? {
          recall: proportion(found, found + missed),
          precision: proportion(found, found + falseAlarms),
          falseDiscovery: proportion(falseAlarms, found + falseAlarms)
        }
      : null
  };
}

/**
 * Scores every case from the runs of its page, and every family from its cases. Families are the
 * registry's concepts, in its order, so a concept with no cases shows as one; a finding no case on
 * its page accounts for is listed apart, never dropped.
 */
export function scoreEval({ families, cases, pageRuns, runsPerCase = RUNS_PER_CASE }) {
  const runsOf = (page) => pageRuns.filter((pageRun) => pageRun.page === page);
  const scoredCases = cases.map((testCase) =>
    scoreCase(
      testCase,
      runsOf(testCase.page).map((pageRun) => observeCase(testCase, pageRun))
    )
  );
  const familyIds = new Set(families.map(({ id }) => id));
  const allFamilies = [
    ...families,
    ...[...new Set(cases.map(({ family }) => family))]
      .filter((id) => !familyIds.has(id))
      .map((id) => ({ id, title: id }))
  ];
  return {
    runsPerCase,
    minCasesForRates: MIN_CASES_FOR_RATES,
    confidenceLevel: CONFIDENCE_LEVEL,
    families: allFamilies.map((family) =>
      scoreFamily(
        family,
        scoredCases.filter((scored) => scored.family === family.id)
      )
    ),
    cases: scoredCases,
    infrastructureErrors: pageRuns
      .filter(({ infrastructureError }) => infrastructureError)
      .map(({ page, run, infrastructureError }) => ({ page, run, error: infrastructureError })),
    unattributed: unattributedFindings(cases, pageRuns)
  };
}

/** Findings no case on their page claims, with how many runs reported each. */
function unattributedFindings(cases, pageRuns) {
  const seen = new Map();
  for (const { page, findings } of pageRuns) {
    const pageCases = cases.filter((testCase) => testCase.page === page);
    for (const finding of findings) {
      if (pageCases.some((testCase) => claims(testCase, finding))) continue;
      const { ruleId, family, selector } = finding;
      const key = JSON.stringify([page, ruleId, selector]);
      const entry = seen.get(key) ?? { page, ruleId, family, selector, runs: 0 };
      entry.runs += 1;
      seen.set(key, entry);
    }
  }
  return [...seen.values()];
}

function uniqueFindings(found) {
  const byKey = new Map(found.map((finding) => [`${finding.ruleId} ${finding.selector}`, finding]));
  return [...byKey.values()];
}

// Markdown ---------------------------------------------------------------------------------------

/** The eval as Markdown: one row per family, then every case, then what no case accounts for. */
export function evalMarkdown(result, meta = {}) {
  const lines = [
    "# AEE eval: each check family on the test lab's known answers",
    "",
    `Each page ran ${result.runsPerCase} times${meta.generatedAt ? ` on ${meta.generatedAt}` : ""}. ` +
      "Each family stands on its own: there is no score across families (ADR 0006). " +
      `A family's rates, with their ${percent(result.confidenceLevel)} interval, show once it has ` +
      `${result.minCasesForRates} cases with a bug and ${result.minCasesForRates} without; until then it says "insufficient data".`,
    "",
    "| Family | Known bugs found | False alarms | Undecided | n (bug + clean) | Found at the right element | Same answer every run | Recall | Precision | False discovery |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ...result.families.map(familyRow),
    "",
    ...result.families
      .filter((family) => family.bugCases + family.cleanCases > 0)
      .map(familySentence),
    "",
    "## Every case",
    "",
    "| Case | Family | Expected | Each run | Result |",
    "| --- | --- | --- | --- | --- |",
    ...result.cases.map(caseRow),
    ""
  ];
  if (result.infrastructureErrors.length > 0) {
    lines.push(
      "## Runs that did not finish",
      "",
      "Not about the page: their cases count as unknown.",
      "",
      ...result.infrastructureErrors.map(
        ({ page, run, error }) => `- ${code(page)}, run ${run}: ${error}`
      ),
      ""
    );
  }
  lines.push("## Findings no case accounts for", "");
  if (result.unattributed.length === 0) {
    lines.push("None.");
  } else {
    lines.push(
      "Findings that no case on their page is about: another family's, one at an element no clean case names, or one of no family in the registry. They are not counted above; each needs a case or a fix.",
      "",
      "| Page | Rule | Family | Element | Runs |",
      "| --- | --- | --- | --- | --- |",
      ...result.unattributed.map(
        ({ page, ruleId, family, selector, runs }) =>
          `| ${code(page)} | ${code(ruleId)} | ${family ?? "none"} | ${code(selector)} | ${runs} of ${result.runsPerCase} |`
      )
    );
  }
  return `${lines.join("\n")}\n`;
}

function familyRow(family) {
  const n = family.bugCases + family.cleanCases;
  if (n === 0) return `| ${family.title} | no cases | — | — | 0 | — | — | — | — | — |`;
  const rates = family.rates
    ? [family.rates.recall, family.rates.precision, family.rates.falseDiscovery].map(rateCell)
    : ["insufficient data", "insufficient data", "insufficient data"];
  return [
    "",
    family.title,
    `${family.found} of ${family.bugCases}`,
    `${family.falseAlarms} of ${family.cleanCases}`,
    String(family.undecided),
    `${family.bugCases} + ${family.cleanCases}`,
    `${family.elementMatch.matched} of ${family.elementMatch.of}`,
    `${family.repeatable.cases} of ${family.repeatable.of}`,
    ...rates,
    ""
  ]
    .join(" | ")
    .trim();
}

function familySentence(family) {
  const missedUndecided = family.missedUndecided
    ? ` (${family.missedUndecided} of the misses undecided)`
    : "";
  return (
    `- **${family.title}:** found ${family.found} of ${family.bugCases} known ${plural(family.bugCases, "bug")}${missedUndecided}, ` +
    `${family.falseAlarms} false ${plural(family.falseAlarms, "alarm")} on ${family.cleanCases} clean ${plural(family.cleanCases, "case")}, ` +
    `${family.undecided} undecided. n = ${family.bugCases} + ${family.cleanCases}${family.sufficient ? "." : ": insufficient data."}`
  );
}

function caseRow(scored) {
  const where =
    scored.result === "found" && scored.atExpectedElement === false
      ? `, but at ${scored.found.map(({ selector }) => code(selector)).join(", ")}`
      : scored.result === "false alarm"
        ? `: ${scored.found.map(({ ruleId, selector }) => `${code(ruleId)} at ${code(selector)}`).join(", ")}`
        : "";
  const reason = scored.reason ? ` (${scored.reason})` : "";
  return `| ${code(scored.id)} | ${scored.family} | ${describeExpected(scored.expected)} | ${scored.runs.join(", ")} | ${scored.result}${where}${reason} |`;
}

/** A case's known answer in words, such as "failed at `#archive-project`". */
export function describeExpected({ outcome, element }) {
  return element ? `${outcome} at ${code(element)}` : outcome;
}

function rateCell(rate) {
  if (!rate) return "no cases";
  const [low, high] = rate.interval;
  return `${percent(rate.value)} (${percent(low)}–${percent(high)})`;
}

function percent(value) {
  return `${Math.round(value * 100)}%`;
}

function plural(count, word) {
  return count === 1 ? word : `${word}s`;
}

/** A code span that is safe in a table cell: a pipe would end the cell, and a backtick the span. */
export function code(text) {
  return `\`${String(text).replaceAll("`", "'").replaceAll("|", "\\|")}\``;
}
