// The eval's baseline (step 11.4): a change in any case is named with its family, never only
// totalled, and a run that did not finish can never become the baseline.
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  baselineOf,
  compareWithBaseline,
  comparisonAnnotations,
  comparisonMarkdown,
  unfinishedCases
} from "./eval-baseline.mjs";
import { RUNS_PER_CASE, scoreEval } from "./eval-score.mjs";

const families = [
  { id: "accessible-name", title: "Accessible names" },
  { id: "status-messages", title: "Status messages" }
];
const fixedPage = "test-case.html?case=fixed";
const pageOf = (id) => `test-case.html?case=${id}`;

const cases = [
  ["archive", "accessible-name"],
  ["silent-save", "status-messages"]
].flatMap(([id, family]) => [
  {
    id,
    issueId: id,
    family,
    page: pageOf(id),
    expected: { outcome: "failed", element: `#${id}` }
  },
  {
    id: `${id}/fixed`,
    issueId: id,
    family,
    page: fixedPage,
    expected: { outcome: "passed", element: `#${id}` }
  }
]);

const finding = (ruleId, family, selector) => ({ ruleId, family, selector, matches: [selector] });
const buttonName = finding("button-name", "accessible-name", "#archive");
const silentStatus = finding("silent-status", "status-messages", "#silent-save");

/** Scores the lab where each check finds its bug, with some pages answering differently. */
function evalWith(pages = {}, { runs = RUNS_PER_CASE, evalCases = cases } = {}) {
  const observed = {
    [pageOf("archive")]: { findings: [buttonName] },
    [pageOf("silent-save")]: { findings: [silentStatus] },
    [fixedPage]: {},
    ...pages
  };
  const pageRuns = Object.entries(observed).flatMap(([page, seen]) =>
    Array.from({ length: runs }, (_, index) => ({
      page,
      run: index + 1,
      findings: [],
      undecided: [],
      ...seen
    }))
  );
  return scoreEval({ families, cases: evalCases, pageRuns });
}

// As the committed file is read: through JSON.
const baseline = JSON.parse(JSON.stringify(baselineOf(evalWith())));

test("the same answers change nothing", () => {
  assert.deepEqual(compareWithBaseline(baseline, evalWith()), []);
});

test("a check that stops finding its bug is named, with its case, its family and both answers", () => {
  const result = evalWith({ [pageOf("archive")]: {} });
  const changes = compareWithBaseline(baseline, result);
  assert.deepEqual(changes, [
    {
      name: "case `archive`",
      family: "Accessible names",
      was: "found by `button-name` at `#archive`",
      now: "missed"
    }
  ]);
  assert.match(
    comparisonMarkdown(changes, result),
    /- \*\*Accessible names\*\*, case `archive`: was found by `button-name` at `#archive`, now missed\n/
  );
});

test("a new false alarm on the fixed page is a change", () => {
  const changes = compareWithBaseline(
    baseline,
    evalWith({ [fixedPage]: { findings: [silentStatus] } })
  );
  assert.deepEqual(changes, [
    {
      name: "case `silent-save/fixed`",
      family: "Status messages",
      was: "correct",
      now: "false alarm by `silent-status` at `#silent-save`"
    }
  ]);
});

test("a bug still found, but by one check fewer, is a change", () => {
  const both = {
    [pageOf("archive")]: {
      findings: [buttonName, finding("no-name-on-focus", "accessible-name", "#archive")]
    }
  };
  const [change] = compareWithBaseline(baselineOf(evalWith(both)), evalWith());
  assert.equal(
    change.was,
    "found by `button-name` at `#archive`, `no-name-on-focus` at `#archive`"
  );
  assert.equal(change.now, "found by `button-name` at `#archive`");
});

test("findings reported in another order are the same answer", () => {
  const first = buttonName;
  const second = finding("no-name-on-focus", "accessible-name", "#archive");
  const inOrder = evalWith({ [pageOf("archive")]: { findings: [first, second] } });
  const reversed = evalWith({ [pageOf("archive")]: { findings: [second, first] } });
  assert.deepEqual(compareWithBaseline(baselineOf(inOrder), reversed), []);
});

test("a bug found at another element says it is not the expected one", () => {
  const elsewhere = { ...buttonName, selector: "#other", matches: [] };
  const [change] = compareWithBaseline(
    baseline,
    evalWith({ [pageOf("archive")]: { findings: [elsewhere] } })
  );
  assert.equal(change.now, "found by `button-name` at `#other`, not at the expected `#archive`");
});

test("a check that could not decide says why", () => {
  const undecided = [{ ruleId: "button-name", family: "accessible-name" }];
  const [change] = compareWithBaseline(baseline, evalWith({ [pageOf("archive")]: { undecided } }));
  assert.equal(change.now, "missed (needs review: button-name could not decide)");
});

test("a case that is new, gone or has another known answer is a change", () => {
  const withoutArchive = evalWith(
    {},
    { evalCases: cases.filter(({ issueId }) => issueId !== "archive") }
  );
  const gone = compareWithBaseline(baseline, withoutArchive).find(
    ({ name }) => name === "case `archive`"
  );
  assert.equal(gone.family, "Accessible names");
  assert.equal(gone.now, "not in the eval");

  const added = compareWithBaseline(baselineOf(withoutArchive), evalWith()).find(
    ({ name }) => name === "case `archive`"
  );
  assert.equal(added.was, "not in the baseline");

  const inapplicable = cases.map((testCase) =>
    testCase.id === "archive/fixed"
      ? { ...testCase, expected: { outcome: "inapplicable" } }
      : testCase
  );
  assert.deepEqual(compareWithBaseline(baseline, evalWith({}, { evalCases: inapplicable })), [
    {
      name: "case `archive/fixed`",
      family: "Accessible names",
      was: "correct (known answer: passed at `#archive`)",
      now: "correct (known answer: inapplicable)"
    }
  ]);
});

test("a case that moves to another family names both", () => {
  const moved = cases.map((testCase) =>
    testCase.id === "silent-save/fixed" ? { ...testCase, family: "accessible-name" } : testCase
  );
  assert.deepEqual(compareWithBaseline(baseline, evalWith({}, { evalCases: moved })), [
    {
      name: "case `silent-save/fixed`",
      family: "Accessible names",
      was: "correct (family: Status messages)",
      now: "correct (family: Accessible names)"
    }
  ]);
});

test("a finding no case accounts for is a change when it appears and when it goes", () => {
  const stray = { ...silentStatus, selector: "#elsewhere", matches: [] };
  const withStray = evalWith({ [pageOf("archive")]: { findings: [buttonName, stray] } });
  const appeared = {
    name: "`silent-status` at `#elsewhere` on `test-case.html?case=archive`, a finding no case accounts for",
    family: "Status messages",
    was: "not reported",
    now: "reported in 3 of 3 runs"
  };
  assert.deepEqual(compareWithBaseline(baseline, withStray), [appeared]);
  assert.deepEqual(compareWithBaseline(baselineOf(withStray), evalWith()), [
    { ...appeared, was: appeared.now, now: appeared.was }
  ]);
});

test("a finding of no family says so", () => {
  const stray = { ruleId: "region", family: null, selector: "main", matches: [] };
  const [change] = compareWithBaseline(baseline, evalWith({ [fixedPage]: { findings: [stray] } }));
  assert.equal(change.family, "No family");
});

test("a run that broke or is missing leaves its cases unfinished, so they cannot be a baseline", () => {
  assert.deepEqual(unfinishedCases(evalWith()), []);
  const broken = evalWith({
    [pageOf("archive")]: { infrastructureError: "page.goto: timed out" }
  });
  assert.deepEqual(unfinishedCases(broken), ["archive"]);
  assert.throws(() => baselineOf(broken), /archive/);
  assert.equal(unfinishedCases(evalWith({}, { runs: RUNS_PER_CASE - 1 })).length, cases.length);
});

test("the comparison says how to accept a change, but not when a run did not finish", () => {
  const changed = evalWith({ [pageOf("archive")]: {} });
  assert.match(
    comparisonMarkdown(compareWithBaseline(baseline, changed), changed),
    /npm run eval -- --update-snapshots/
  );
  const broken = evalWith({
    [pageOf("archive")]: { infrastructureError: "page.goto: timed out" }
  });
  const markdown = comparisonMarkdown(compareWithBaseline(baseline, broken), broken);
  assert.match(markdown, /case `archive`: .*now missed \(the run did not finish: page\.goto/);
  assert.match(markdown, /did not finish.*run the eval again/i);
  assert.doesNotMatch(markdown, /--update-snapshots/);
});

test("each change is one GitHub error line, naming its family and case", () => {
  const changes = compareWithBaseline(baseline, evalWith({ [pageOf("archive")]: {} }));
  assert.equal(
    comparisonAnnotations(changes),
    "::error::Accessible names, case archive: was found by button-name at #archive, now missed\n"
  );
  assert.equal(comparisonAnnotations([]), "");
});

test("a reason with line breaks or a percent sign stays one whole annotation", () => {
  const broken = evalWith({
    [pageOf("archive")]: { infrastructureError: "timed out\nat 50%" }
  });
  assert.match(
    comparisonAnnotations(compareWithBaseline(baseline, broken)),
    /^::error::Accessible names, case archive: .*timed out%0Aat 50%25\)\n$/
  );
});

test("accepted changes ask only for the baseline to be committed", () => {
  const changed = evalWith({ [pageOf("archive")]: {} });
  const changes = compareWithBaseline(baseline, changed);
  const markdown = comparisonMarkdown(changes, changed, { accepted: true });
  assert.match(markdown, /case `archive`.*now missed\n\nThe baseline now holds these answers/);
  assert.doesNotMatch(markdown, /--update-snapshots/);
});

test("no change is said in words, with the number of cases compared", () => {
  assert.match(comparisonMarkdown([], evalWith()), /All 4 cases answer as in the baseline\./);
});

test("a missing run is said even when the runs that finished answer as in the baseline", () => {
  const oneShort = evalWith({}, { runs: RUNS_PER_CASE - 1 });
  const changes = compareWithBaseline(baseline, oneShort);
  assert.deepEqual(changes, []);
  const markdown = comparisonMarkdown(changes, oneShort);
  assert.match(markdown, /did not finish/);
  assert.doesNotMatch(markdown, /answer as in the baseline/);
});
