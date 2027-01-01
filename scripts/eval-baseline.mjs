// The eval's committed baseline (step 11.4, ADR 0006): what AEE answers on every lab case today.
// CI runs the eval again and compares it case by case, so a pull request that changes an answer
// fails naming the case and its check family. Any change counts, a better answer too: the pull
// request that makes it updates the baseline, so the new answer is reviewed with its cause.
import { code, describeExpected } from "./eval-score.mjs";

/**
 * @typedef {ReturnType<typeof baselineOf>} Baseline What the committed file holds.
 * @typedef {{ name: string, family: string, was: string, now: string }} BaselineChange One answer
 *   that differs from the baseline, in words, with the title of the check family it belongs to.
 */

/**
 * The cases without an answer from every run: a run of their page broke or is missing. They say
 * nothing about a check, so an eval with any of them cannot become the baseline.
 */
export function unfinishedCases(result) {
  const brokenPages = new Set(result.infrastructureErrors.map(({ page }) => page));
  return result.cases
    .filter(({ page, runs }) => brokenPages.has(page) || runs.length < result.runsPerCase)
    .map(({ id }) => id);
}

/** What the baseline file keeps of an eval: each case's answer, and what no case accounts for. */
export function baselineOf(result) {
  const unfinished = unfinishedCases(result);
  if (unfinished.length > 0) {
    throw new Error(
      `The baseline was not updated: not every run finished for ${unfinished.join(", ")}. Run the eval again.`
    );
  }
  return answersOf(result);
}

/** Every answer that differs between the baseline and this eval: in the eval's order, then gone. */
export function compareWithBaseline(baseline, result) {
  const now = answersOf(result);
  const titles = new Map(result.families.map(({ id, title }) => [id, title]));
  const titleOf = (family) => (family === null ? "No family" : (titles.get(family) ?? family));

  const cases = pairs(baseline.cases, now.cases, ({ id }) => id).map(([before, after]) => {
    const differs = (field) =>
      before && after && JSON.stringify(before[field]) !== JSON.stringify(after[field]);
    const describe = (answer) => {
      const context = [
        ...(differs("family") ? [`family: ${titleOf(answer.family)}`] : []),
        ...(differs("expected") ? [`known answer: ${describeExpected(answer.expected)}`] : [])
      ];
      return `${describeAnswer(answer)}${context.length > 0 ? ` (${context.join(", ")})` : ""}`;
    };
    const { id, family } = after ?? before;
    return {
      name: `case ${code(id)}`,
      family: titleOf(family),
      was: before ? describe(before) : "not in the baseline",
      now: after ? describe(after) : "not in the eval"
    };
  });

  const unattributed = pairs(baseline.unattributed, now.unattributed, findingKey).map(
    ([before, after]) => {
      const { page, ruleId, family, selector } = after ?? before;
      const describe = (finding) =>
        finding ? `reported in ${finding.runs} of ${result.runsPerCase} runs` : "not reported";
      return {
        name: `${code(ruleId)} at ${code(selector)} on ${code(page)}, a finding no case accounts for`,
        family: titleOf(family),
        was: describe(before),
        now: describe(after)
      };
    }
  );

  return [...cases, ...unattributed].filter(({ was, now: is }) => was !== is);
}

/** The comparison as Markdown, which also reads as plain text in a CI log. */
export function comparisonMarkdown(changes, result, { accepted = false } = {}) {
  const unfinished = unfinishedCases(result);
  const lines = ["# Compared with the baseline", ""];
  if (changes.length > 0) {
    lines.push(
      ...changes.map(
        ({ name, family, was, now }) => `- **${family}**, ${name}: was ${was}, now ${now}`
      ),
      ""
    );
  }
  if (unfinished.length > 0) {
    lines.push(
      `Some runs did not finish, which is not about the checks: fix what stopped them and run the eval again. Their cases: ${unfinished.map(code).join(", ")}.`
    );
  } else if (changes.length > 0 && accepted) {
    lines.push("The baseline now holds these answers: commit it with the change that made them.");
  } else if (changes.length > 0) {
    lines.push(
      "If a change is not meant, fix the check. If it is, run `npm run eval -- --update-snapshots` and commit the baseline with it."
    );
  } else {
    lines.push(`All ${result.cases.length} cases answer as in the baseline.`);
  }
  return `${lines.join("\n")}\n`;
}

/**
 * Each change as a GitHub Actions error, so the run's page names the case beside the failure and
 * not only its log. Annotations show no Markdown, and GitHub reads %, CR and LF escaped.
 */
export function comparisonAnnotations(changes) {
  return changes
    .map(({ name, family, was, now }) => `${family}, ${name}: was ${was}, now ${now}`)
    .map((text) => text.replaceAll("`", "").replaceAll("%", "%25"))
    .map((text) => text.replaceAll("\r", "%0D").replaceAll("\n", "%0A"))
    .map((text) => `::error::${text}\n`)
    .join("");
}

/** Sorted where the eval's order can vary, so the same answers always make the same file. */
function answersOf({ cases, unattributed }) {
  const findingOrder = (a, b) => compareText(findingKey(a), findingKey(b));
  return {
    cases: cases.map(({ id, family, expected, result, atExpectedElement, found, reason }) => ({
      id,
      family,
      expected,
      result,
      ...(atExpectedElement === null ? {} : { atExpectedElement }),
      found: found.toSorted(findingOrder),
      ...(reason ? { reason } : {})
    })),
    unattributed: unattributed.toSorted(findingOrder)
  };
}

function describeAnswer({ expected, result, atExpectedElement, found, reason }) {
  const by = found.map(({ ruleId, selector }) => `${code(ruleId)} at ${code(selector)}`).join(", ");
  const elsewhere =
    atExpectedElement === false ? `, not at the expected ${code(expected.element)}` : "";
  return `${result}${by ? ` by ${by}` : ""}${elsewhere}${reason ? ` (${reason})` : ""}`;
}

/** Each entry beside its match in the other list, or undefined where it has none. */
function pairs(before, after, keyOf) {
  const old = new Map(before.map((entry) => [keyOf(entry), entry]));
  const current = new Set(after.map(keyOf));
  return [
    ...after.map((entry) => [old.get(keyOf(entry)), entry]),
    ...before.filter((entry) => !current.has(keyOf(entry))).map((entry) => [entry, undefined])
  ];
}

function findingKey({ page = "", ruleId, selector }) {
  return JSON.stringify([page, ruleId, selector]);
}

// By code unit, not by locale, so every machine writes the same order.
function compareText(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}
