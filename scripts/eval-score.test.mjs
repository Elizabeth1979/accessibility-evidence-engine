// The eval's counts follow ADR 0006: per family with its sample size, no score across families,
// and "can't tell" (a broken run, a rule that could not decide, a flaky case) never a pass.
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  evalMarkdown,
  labCases,
  MIN_CASES_FOR_RATES,
  proportion,
  scoreEval
} from "./eval-score.mjs";
import { loadTestLabContract } from "./test-lab-contract.mjs";

const names = { id: "accessible-name", title: "Accessible names" };

/** A bug case and its clean twin, as `labCases` makes them, in one family. */
function pair(id, family = names.id) {
  return [
    {
      id,
      issueId: id,
      family,
      page: `test-case.html?case=${id}`,
      expected: { outcome: "failed", element: `#${id}` }
    },
    {
      id: `${id}/fixed`,
      issueId: id,
      family,
      page: "test-case.html?case=fixed",
      expected: { outcome: "passed", element: `#${id}` }
    }
  ];
}

/** One run of a page: `found` and `undecided` are rule ids in the accessible-name family. */
function pageRun(page, run, { found = [], undecided = [], infrastructureError, at } = {}) {
  return {
    page,
    run,
    ...(infrastructureError ? { infrastructureError } : {}),
    findings: found.map((ruleId) => ({
      ruleId,
      family: names.id,
      selector: at ?? "#archive",
      matches: at && at !== "#archive" ? [] : ["#archive"]
    })),
    undecided: undecided.map((ruleId) => ({ ruleId, family: names.id }))
  };
}

/** The same page run three times, each with its own observations. */
function threeRuns(page, ...observed) {
  return observed.map((options, index) => pageRun(page, index + 1, options));
}

const fixedPage = "test-case.html?case=fixed";
const ownPage = "test-case.html?case=archive";

test("every lab issue is two cases: its own page, where it fails, and its fixed twin", () => {
  const contract = loadTestLabContract();
  const cases = labCases(contract);
  assert.equal(cases.length, contract.issues.length * 2);
  assert.deepEqual(
    cases.filter(({ issueId }) => issueId === "hover-only-plan-details"),
    [
      {
        id: "hover-only-plan-details",
        issueId: "hover-only-plan-details",
        family: "hover-focus-equivalence",
        page: "test-case.html?case=hover-only-plan-details",
        expected: { outcome: "failed", element: "#plan-details" }
      },
      {
        id: "hover-only-plan-details/fixed",
        issueId: "hover-only-plan-details",
        family: "hover-focus-equivalence",
        page: "test-case.html?case=fixed",
        expected: { outcome: "inapplicable" }
      }
    ]
  );
});

test("a family with no cases is listed with no counts and no rates", () => {
  const result = scoreEval({
    families: [names, { id: "status-messages", title: "Status messages" }],
    cases: pair("archive"),
    pageRuns: [
      ...threeRuns(
        ownPage,
        { found: ["button-name"] },
        { found: ["button-name"] },
        { found: ["button-name"] }
      ),
      ...threeRuns(fixedPage, {}, {}, {})
    ]
  });
  const empty = result.families.find(({ id }) => id === "status-messages");
  assert.deepEqual(
    {
      bugCases: empty.bugCases,
      cleanCases: empty.cleanCases,
      found: empty.found,
      falseAlarms: empty.falseAlarms,
      sufficient: empty.sufficient,
      rates: empty.rates
    },
    { bugCases: 0, cleanCases: 0, found: 0, falseAlarms: 0, sufficient: false, rates: null }
  );
  assert.match(evalMarkdown(result), /\| Status messages \| no cases \|/);
});

test("a found bug and a clean twin with no finding count as found and correct", () => {
  const result = scoreEval({
    families: [names],
    cases: pair("archive"),
    pageRuns: [
      ...threeRuns(
        ownPage,
        { found: ["button-name"] },
        { found: ["button-name"] },
        { found: ["button-name"] }
      ),
      ...threeRuns(fixedPage, {}, {}, {})
    ]
  });
  const [family] = result.families;
  assert.equal(family.found, 1);
  assert.equal(family.correct, 1);
  assert.deepEqual(family.elementMatch, { matched: 1, of: 1 });
  assert.deepEqual(family.repeatable, { cases: 2, of: 2 });
});

test("an unknown outcome is a miss on a bug case and undecided on a clean one, never a pass", () => {
  const result = scoreEval({
    families: [names],
    cases: pair("archive"),
    pageRuns: [
      ...threeRuns(
        ownPage,
        { undecided: ["button-name"] },
        { undecided: ["button-name"] },
        { undecided: ["button-name"] }
      ),
      ...threeRuns(
        fixedPage,
        { undecided: ["label"] },
        { undecided: ["label"] },
        { undecided: ["label"] }
      )
    ]
  });
  const [bug, clean] = result.cases;
  assert.equal(bug.outcome, "unknown");
  assert.equal(bug.result, "missed");
  assert.equal(bug.reason, "needs review: button-name could not decide");
  assert.equal(clean.result, "undecided");
  const [family] = result.families;
  assert.equal(family.found, 0);
  assert.equal(family.missedUndecided, 1);
  assert.equal(family.correct, 0);
  assert.equal(family.undecided, 1);
  assert.equal(family.falseAlarms, 0);
});

test("a finding beats a rule of the same family that could not decide", () => {
  const result = scoreEval({
    families: [names],
    cases: pair("archive"),
    pageRuns: [
      ...threeRuns(ownPage, ...Array(3).fill({ found: ["button-name"], undecided: ["label"] })),
      ...threeRuns(fixedPage, {}, {}, {})
    ]
  });
  assert.equal(result.cases[0].result, "found");
});

test("a run that did not finish leaves its cases unknown, and is listed apart from the page", () => {
  const result = scoreEval({
    families: [names],
    cases: pair("archive"),
    pageRuns: [
      ...threeRuns(ownPage, ...Array(3).fill({ infrastructureError: "page.goto: timed out" })),
      ...threeRuns(fixedPage, {}, {}, {})
    ]
  });
  assert.equal(result.cases[0].result, "missed");
  assert.equal(result.cases[0].reason, "the run did not finish: page.goto: timed out");
  assert.equal(result.infrastructureErrors.length, 3);
  assert.match(evalMarkdown(result), /## Runs that did not finish\n\nNot about the page/);
});

test("a flaky case has no one answer: a miss with a bug, undecided without, and not repeatable", () => {
  const result = scoreEval({
    families: [names],
    cases: pair("archive"),
    pageRuns: [
      ...threeRuns(ownPage, { found: ["button-name"] }, {}, { found: ["button-name"] }),
      ...threeRuns(fixedPage, {}, { found: ["button-name"], at: "#archive" }, {})
    ]
  });
  const [bug, clean] = result.cases;
  assert.deepEqual(bug.runs, ["failed", "no finding", "failed"]);
  assert.equal(bug.result, "missed");
  assert.equal(bug.reason, "flaky: the runs said failed, no finding, failed");
  assert.equal(clean.result, "undecided");
  const [family] = result.families;
  assert.equal(family.flaky, 2);
  assert.deepEqual(family.repeatable, { cases: 0, of: 2 });
  assert.equal(family.falseAlarms, 0);
});

test("a bug found at another element is found, but not at the right element", () => {
  const result = scoreEval({
    families: [names],
    cases: pair("archive"),
    pageRuns: [
      ...threeRuns(ownPage, ...Array(3).fill({ found: ["button-name"], at: "#other" })),
      ...threeRuns(fixedPage, {}, {}, {})
    ]
  });
  assert.equal(result.cases[0].result, "found");
  assert.equal(result.cases[0].atExpectedElement, false);
  assert.deepEqual(result.families[0].elementMatch, { matched: 0, of: 1 });
  assert.match(evalMarkdown(result), /found, but at `#other`/);
});

test("a finding on a clean case is a false alarm, and one no case accounts for is listed apart", () => {
  const result = scoreEval({
    families: [names],
    cases: pair("archive"),
    pageRuns: [
      ...threeRuns(ownPage, ...Array(3).fill({ found: ["button-name"] })),
      ...[1, 2, 3].map((run) => ({
        ...pageRun(fixedPage, run, { found: ["button-name"] }),
        findings: [
          { ruleId: "button-name", family: names.id, selector: "#archive", matches: ["#archive"] },
          { ruleId: "region", family: null, selector: "main", matches: [] }
        ]
      }))
    ]
  });
  assert.equal(result.cases[1].result, "false alarm");
  assert.equal(result.families[0].falseAlarms, 1);
  assert.deepEqual(result.unattributed, [
    { page: fixedPage, ruleId: "region", family: null, selector: "main", runs: 3 }
  ]);
});

test(`under ${MIN_CASES_FOR_RATES} bug and ${MIN_CASES_FOR_RATES} clean cases a family says "insufficient data", never a percentage`, () => {
  const cases = Array.from({ length: MIN_CASES_FOR_RATES - 1 }, (_, i) => pair(`bug-${i}`)).flat();
  const result = scoreEval({
    families: [names],
    cases,
    pageRuns: [...new Set(cases.map(({ page }) => page))].flatMap((page) =>
      threeRuns(page, {}, {}, {})
    )
  });
  const [family] = result.families;
  assert.equal(family.sufficient, false);
  assert.equal(family.rates, null);
  const markdown = evalMarkdown(result);
  assert.match(markdown, /insufficient data/);
  const row = markdown.split("\n").find((line) => line.startsWith("| Accessible names |"));
  assert.doesNotMatch(row, /%/);
});

test("with enough cases a family shows recall, precision and false discovery with exact intervals", () => {
  const cases = Array.from({ length: MIN_CASES_FOR_RATES }, (_, i) => pair(`bug-${i}`)).flat();
  const pageRuns = [...new Set(cases.map(({ page }) => page))].flatMap((page) => {
    // Two of the bugs are missed; the fixed page carries a false alarm on bug-0's element.
    if (page === fixedPage) {
      return [1, 2, 3].map((run) => ({
        page,
        run,
        findings: [
          { ruleId: "button-name", family: names.id, selector: "#bug-0", matches: ["#bug-0"] }
        ],
        undecided: []
      }));
    }
    const missed = page.endsWith("bug-1") || page.endsWith("bug-2");
    const id = page.split("=")[1];
    return [1, 2, 3].map((run) => ({
      page,
      run,
      findings: missed
        ? []
        : [{ ruleId: "button-name", family: names.id, selector: `#${id}`, matches: [`#${id}`] }],
      undecided: []
    }));
  });
  const [family] = scoreEval({ families: [names], cases, pageRuns }).families;
  assert.equal(family.sufficient, true);
  assert.equal(family.found, 18);
  assert.equal(family.missed, 2);
  // The false alarm is at bug-0's element, so only bug-0's twin has it, not every twin on the page.
  assert.equal(family.falseAlarms, 1);
  assert.equal(family.correct, 19);
  assert.deepEqual(family.rates.recall, proportion(18, 20));
  assert.equal(family.rates.recall.value, 0.9);
  // R: binom.test(18, 20)$conf.int is 0.6830173 0.9876515.
  assert.deepEqual(
    family.rates.recall.interval.map((bound) => Number(bound.toFixed(7))),
    [0.6830173, 0.9876515]
  );
  assert.equal(family.rates.precision.value, 18 / 19);
  assert.equal(family.rates.falseDiscovery.value, 1 / 19);
});

test("a finding of the family at an element no clean case names is listed apart, not a false alarm", () => {
  const result = scoreEval({
    families: [names],
    cases: pair("archive"),
    pageRuns: [
      ...threeRuns(ownPage, ...Array(3).fill({ found: ["button-name"] })),
      ...threeRuns(fixedPage, ...Array(3).fill({ found: ["link-name"], at: "#elsewhere" }))
    ]
  });
  assert.equal(result.cases[1].result, "correct");
  assert.deepEqual(result.unattributed, [
    { page: fixedPage, ruleId: "link-name", family: names.id, selector: "#elsewhere", runs: 3 }
  ]);
});

test("a proportion of no trials is no rate, not 0%", () => {
  assert.equal(proportion(0, 0), null);
});

test("the Markdown gives each family alone, with its n, and no score across families", () => {
  const result = scoreEval({
    families: [names, { id: "status-messages", title: "Status messages" }],
    cases: [...pair("archive"), ...pair("silent", "status-messages")],
    pageRuns: [
      ...threeRuns(ownPage, ...Array(3).fill({ found: ["button-name"] })),
      ...threeRuns("test-case.html?case=silent", {}, {}, {}),
      ...threeRuns(fixedPage, {}, {}, {})
    ]
  });
  const markdown = evalMarkdown(result);
  assert.match(
    markdown,
    /- \*\*Accessible names:\*\* found 1 of 1 known bug, 0 false alarms on 1 clean case, 0 undecided\. n = 1 \+ 1: insufficient data\./
  );
  assert.match(markdown, /- \*\*Status messages:\*\* found 0 of 1 known bug/);
  assert.doesNotMatch(markdown, /overall|total score|all families/i);
});
