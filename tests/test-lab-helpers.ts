import { readFile } from "node:fs/promises";
import path from "node:path";

import type { Browser, TestInfo } from "@playwright/test";

import { createStubModelProvider, type ModelProvider, type ModelRequest } from "@aee/ai-fixes";
import { SWEEP_FINDING_CONCEPTS } from "@aee/playwright";

import { loadTestLabContract } from "../scripts/test-lab-contract.mjs";
import { runApprovedScenario, serveDirectory, startHtmlServer } from "./scenario-helpers";

// A heading as a screen reader lists it: its level and accessible name, from the accessibility tree.
export interface LabHeading {
  level: number;
  name: string;
}

export interface LabPage {
  title: string;
  url: string;
  headingOutline: LabHeading[];
}

export interface LabIssue {
  id: string;
  concept: string;
  family: string;
  axeRule?: string;
  sweepFinding?: string;
  plannedStep?: string;
  /** What a correct check says, written with the case; never taken from a judge (ADR 0006). */
  expected: {
    ownPage: { outcome: "failed"; element: string };
    fixedPage: { outcome: "passed"; element: string } | { outcome: "inapplicable" };
  };
}

// The contract is the known answer: the demo page must show exactly its issues' axe rules and
// sweep findings, each issue's own page only its own, and the fixed page none. The lab page is
// generated from the same file, and both read it through its schema.
export const contract = loadTestLabContract() as {
  pages: { issues: LabPage; fixed: LabPage };
  issuePage: { urlTemplate: string };
  issues: LabIssue[];
};

export interface ScenarioReport {
  verdict: string;
  completeness: { status: string };
  artifacts: Array<{ kind: string; path: string; provenance?: { laneId?: string } }>;
  synthesis: {
    conclusion: string;
    status: Array<{ id: string; verdict: string; detail: string }>;
    /** Axe rules that could not decide and need a person, advisory ones left out. */
    uniqueIncompleteRules: string[];
    findings: Array<{
      ruleId: string;
      advisory: boolean;
      instances: Array<{ selector: string }>;
      pattern?: { url: string };
      checkpoints: Array<{ sweepPath?: string }>;
      remediation: {
        ai: {
          used: boolean;
          status: string;
          reason: string;
          providerId?: string;
          suggestions?: Array<{ selector: string; text: string; classification?: string }>;
          notes?: string[];
        };
      };
    }>;
  };
  ai: { present: boolean; label: string };
}

const sweepKinds = new Set(Object.keys(SWEEP_FINDING_CONCEPTS));
/** Enough reader moves to land on every named and unnamed control near the top of either page. */
export const readerWalk = ["start", ...Array<string>(5).fill("next-control")];

/**
 * The stub fixture: a model that answers each specialist with the fixed page's own names, so a
 * test runs the whole AI path with no real model. It records what it was asked.
 */
export function labFixtureModel(): { provider: ModelProvider; requests: ModelRequest[] } {
  const fixedPageNames: Record<string, string> = {
    "#archive-project": "Archive Project Alpha",
    "#help-link": "Help with projects",
    "#usage-chart": "Reviews per day: 12 on Monday, rising to 30 on Friday."
  };
  const requests: ModelRequest[] = [];
  return {
    requests,
    provider: {
      id: "lab-fixture",
      async ask(request) {
        requests.push(request);
        const { selector } = request.input as { selector: string };
        const answer = {
          rationale: "The fixed demo page uses this wording.",
          confidence: 1,
          citedEvidenceIds: ["nearbyText"]
        };
        // The two readings of the page's look rest on its screenshot and the sweep's finding.
        const seen = { ...answer, citedEvidenceIds: ["screenshot", "finding"] };
        switch (request.name) {
          case "image_purpose_specialist":
            return {
              ...answer,
              classification: "informative",
              suggestedAlternative: fixedPageNames[selector]
            };
          case "color_meaning_specialist":
            return { ...seen, colorCarriesMeaning: true, meaning: "Over the storage limit" };
          case "text_image_specialist":
            return {
              ...seen,
              showsText: true,
              text: "Upgrade to Team for unlimited projects",
              isLogo: false
            };
          default:
            return { ...answer, suggestedName: fixedPageNames[selector] };
        }
      }
    }
  };
}

/**
 * Runs `aee run` on a lab page over http, as a user would, and reads back its report. No model is
 * asked unless a test passes one, whatever the environment says.
 */
export async function runOnLabPage(
  browser: Browser,
  labPage: Pick<LabPage, "title" | "url">,
  allowedActions: string[],
  testInfo: TestInfo,
  {
    readerCommands = ["start"],
    aiProvider = createStubModelProvider()
  }: { readerCommands?: string[]; aiProvider?: ModelProvider } = {}
) {
  const server = await startHtmlServer(serveDirectory("site"));
  try {
    const result = await runApprovedScenario(
      browser,
      `schemaVersion: 0.1.0
id: test-lab
target:
  url: ${server.origin}/
standard:
  name: WCAG
  version: "2.2"
  levels: [A, AA]
profile: core
goal: Find every issue the lab page is known to have.
journeys:
  - id: lab-page
    name: ${JSON.stringify(labPage.title)}
    goal: Read and operate the page.
    startPath: ${JSON.stringify(`/${labPage.url}`)}
    allowedActions: [${allowedActions.join(", ")}]
    forbiddenActions: [submit-forms]
    virtualScreenReaderCommands: [${readerCommands.join(", ")}]
approval:
  required: true
`,
      testInfo,
      { aiProvider }
    );
    const report = JSON.parse(await readFile(result.reportFiles.json, "utf8")) as ScenarioReport;
    const sweepArtifact = report.artifacts.find(({ kind }) => kind === "keyboard-pointer-sweep");
    const sweep = JSON.parse(
      await readFile(path.join(result.outputDir, sweepArtifact!.path), "utf8")
    ) as { activated: string[] };
    return {
      report,
      outputDir: result.outputDir,
      reportFiles: result.reportFiles,
      activated: sweep.activated,
      sweepFindings: report.synthesis.findings.filter(({ ruleId }) => sweepKinds.has(ruleId))
    };
  } finally {
    await server.close();
  }
}
