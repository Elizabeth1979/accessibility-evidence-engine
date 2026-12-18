import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import {
  focusPlace,
  frameNotReadNotes,
  frameNotes,
  READER_NOTES_LEGEND,
  readerFocusOf,
  redactUrl,
  type AccessibilityChanges,
  type AccessibilityNodeRef,
  type ArtifactKind,
  type EvidenceRecord,
  type LiveRegionAnnouncement,
  type ObserverContext,
  type ObserverPlugin,
  type ReaderFrameCrossing
} from "@aee/core";

import { diffAccessibilityTrees } from "./accessibility-changes";

export { diffAccessibilityTrees } from "./accessibility-changes";

export const defaultObserverManifests = [
  {
    id: "dom",
    displayName: "DOM Observer",
    version: "0.1.0",
    kind: "observer" as const,
    capabilities: ["dom-snapshot", "change-detection"]
  },
  {
    id: "accessibility-tree",
    displayName: "Accessibility Tree Observer",
    version: "0.2.0",
    kind: "observer" as const,
    capabilities: ["accessibility-tree", "semantic-index"]
  },
  {
    id: "focus",
    displayName: "Focus Observer",
    version: "0.1.0",
    kind: "observer" as const,
    capabilities: ["focus-state", "target-tracking"]
  },
  {
    id: "visual",
    displayName: "Visual Observer",
    version: "0.1.0",
    kind: "observer" as const,
    capabilities: ["viewport-screenshot", "full-page-screenshot"]
  },
  {
    id: "network",
    displayName: "Network Observer",
    version: "0.1.0",
    kind: "observer" as const,
    capabilities: ["network-log"]
  },
  {
    id: "guidepup-screen-reader",
    displayName: "Guidepup Screen Reader Observer",
    version: "0.1.0",
    kind: "observer" as const,
    capabilities: []
  },
  {
    id: "axe",
    displayName: "axe Observer",
    version: "0.2.0",
    kind: "observer" as const,
    capabilities: ["axe-core-4.14", "wcag-2.2-a-aa", "raw-results"]
  },
  {
    id: "virtual-screen-reader",
    displayName: "Portable Virtual Screen Reader Observer",
    version: "0.2.0",
    kind: "observer" as const,
    capabilities: [
      "guide-navigation",
      "json-transcript",
      "text-transcript",
      "focus-separation",
      "semantic-target"
    ]
  },
  {
    id: "element-map",
    displayName: "Element Map Observer",
    version: "0.1.0",
    kind: "observer" as const,
    capabilities: ["element-map", "element-boxes"]
  }
];

/** Which axe rules to run: every rule with one of `tags`, plus axe's experimental rules with one of `experimentalTags`. */
export interface AxeAnalysisOptions {
  tags: string[];
  experimentalTags?: string[];
}

export interface RuntimeObserverContext extends ObserverContext {
  page?: {
    content(): Promise<string>;
    snapshotAccessibilityTree?(options?: unknown): Promise<unknown>;
    snapshotFocusTarget?(options?: unknown): Promise<unknown>;
    snapshotElementMap?(): Promise<unknown>;
    snapshotScreenshot?(options?: { fullPage?: boolean }): Promise<Uint8Array>;
    runAxeAnalysis?(options: AxeAnalysisOptions): Promise<unknown>;
    snapshotVirtualScreenReaderTranscript?(): Promise<unknown>;
    /** Starts the virtual reader hearing the page's live regions. */
    listenVirtualScreenReader?(): Promise<void>;
    setupNetworkTracking?(options?: unknown): Promise<void>;
    snapshotNetworkLog?(options?: unknown): Promise<unknown>;
    teardownNetworkTracking?(options?: unknown): Promise<void>;
  };
  artifactDir?: string;
  captureLabel?: string;
  runtimeState?: {
    domBeforeHtml?: string;
    /** The accessibility tree as it was before the interaction, to compare the after tree with. */
    accessibilityTreeBefore?: unknown;
    /** The accessibility tree as the run started watching the page untouched. */
    accessibilityTreeWatchStart?: unknown;
    /** Why the tree could not be read as the watch started. */
    accessibilityTreeWatchError?: string;
    networkBeforeSummary?: NetworkLogSummary;
    /** How many entries the transcript held as the run started. */
    virtualScreenReaderBaselineEntryCount?: number;
    /**
     * How many live-region announcements the transcript held as the run started, and from the
     * "before" capture on, as that capture ended.
     */
    virtualScreenReaderBaselineLiveCount?: number;
  };
}

interface NetworkEventRecord {
  kind: "request" | "response";
  url: string;
  method?: string;
  status?: number;
  ok?: boolean;
  resourceType?: string;
  timestamp?: string;
  requestId?: number;
  noise: boolean;
}

interface NetworkLogSummary {
  events: NetworkEventRecord[];
  eventCount: number;
  interestingEventCount: number;
  filteredNoiseCount: number;
  requestCount: number;
  responseCount: number;
  matchedResponseCount: number;
  unmatchedRequestCount: number;
  unmatchedResponseCount: number;
  interestingUrls: string[];
}

export function createDomObserver(): ObserverPlugin {
  return {
    manifest: defaultObserverManifests[0],
    async captureBefore(context: ObserverContext): Promise<EvidenceRecord[]> {
      return [await captureDomRecord(context as RuntimeObserverContext, "before")];
    },
    async captureAfter(context: ObserverContext): Promise<EvidenceRecord[]> {
      return [await captureDomRecord(context as RuntimeObserverContext, "after")];
    }
  };
}

export function createAccessibilityTreeObserver(): ObserverPlugin {
  return {
    manifest: defaultObserverManifests[1],
    async startWatchWithoutInput(context: ObserverContext): Promise<void> {
      await recordAccessibilityTreeWatchStart(context as RuntimeObserverContext);
    },
    async captureBefore(context: ObserverContext): Promise<EvidenceRecord[]> {
      return [await captureAccessibilityRecord(context as RuntimeObserverContext, "before")];
    },
    async captureAfter(context: ObserverContext): Promise<EvidenceRecord[]> {
      return [await captureAccessibilityRecord(context as RuntimeObserverContext, "after")];
    }
  };
}

export function createFocusObserver(): ObserverPlugin {
  return {
    manifest: defaultObserverManifests[2],
    async captureBefore(context: ObserverContext): Promise<EvidenceRecord[]> {
      return [await captureFocusRecord(context as RuntimeObserverContext, "before")];
    },
    async captureAfter(context: ObserverContext): Promise<EvidenceRecord[]> {
      return [await captureFocusRecord(context as RuntimeObserverContext, "after")];
    }
  };
}

export function createVisualObserver(): ObserverPlugin {
  return {
    manifest: defaultObserverManifests[3],
    async captureBefore(context: ObserverContext): Promise<EvidenceRecord[]> {
      return [await captureVisualRecord(context as RuntimeObserverContext, "before")];
    },
    async captureAfter(context: ObserverContext): Promise<EvidenceRecord[]> {
      return [await captureVisualRecord(context as RuntimeObserverContext, "after")];
    }
  };
}

export function createNetworkObserver(): ObserverPlugin {
  return {
    manifest: defaultObserverManifests[4],
    async setup(context: ObserverContext): Promise<void> {
      await setupNetworkTracking(context as RuntimeObserverContext);
    },
    async captureBefore(context: ObserverContext): Promise<EvidenceRecord[]> {
      return [await captureNetworkRecord(context as RuntimeObserverContext, "before")];
    },
    async captureAfter(context: ObserverContext): Promise<EvidenceRecord[]> {
      return [await captureNetworkRecord(context as RuntimeObserverContext, "after")];
    },
    async teardown(context: ObserverContext): Promise<void> {
      await teardownNetworkTracking(context as RuntimeObserverContext);
    }
  };
}

export function createAxeObserver(): ObserverPlugin {
  return {
    manifest: defaultObserverManifests[6],
    async captureBefore(context: ObserverContext): Promise<EvidenceRecord[]> {
      return [await captureAxeRecord(context as RuntimeObserverContext, "before")];
    },
    async captureAfter(context: ObserverContext): Promise<EvidenceRecord[]> {
      return [await captureAxeRecord(context as RuntimeObserverContext, "after")];
    }
  };
}

export function createVirtualScreenReaderObserver(): ObserverPlugin {
  const manifest = defaultObserverManifests.find(
    (candidate) => candidate.id === "virtual-screen-reader"
  );

  if (!manifest) {
    throw new Error("Missing virtual screen-reader observer manifest.");
  }

  return {
    manifest,
    // A command's entries are those added after the run starts, so a run that captures only after
    // the command, as a read-only one does, still knows which entries are its own.
    async setup(context: ObserverContext): Promise<void> {
      await recordVirtualScreenReaderBaseline(context as RuntimeObserverContext);
    },
    async captureBefore(context: ObserverContext): Promise<EvidenceRecord[]> {
      return [await captureVirtualScreenReaderRecord(context as RuntimeObserverContext, "before")];
    },
    async captureAfter(context: ObserverContext): Promise<EvidenceRecord[]> {
      return [await captureVirtualScreenReaderRecord(context as RuntimeObserverContext, "after")];
    }
  };
}

/** Records where each heading and image is, so a report can draw them on the full-page screenshot. */
export function createElementMapObserver(): ObserverPlugin {
  const manifest = defaultObserverManifests.find(({ id }) => id === "element-map")!;
  return {
    manifest,
    async captureBefore(context: ObserverContext): Promise<EvidenceRecord[]> {
      return [await captureElementMapRecord(context as RuntimeObserverContext, "before")];
    },
    async captureAfter(context: ObserverContext): Promise<EvidenceRecord[]> {
      return [await captureElementMapRecord(context as RuntimeObserverContext, "after")];
    }
  };
}

export function createUnsupportedObserver(observerId: string): ObserverPlugin {
  const manifest = defaultObserverManifests.find((candidate) => candidate.id === observerId);

  if (!manifest) {
    throw new Error(`Unknown observer manifest: ${observerId}`);
  }

  return {
    manifest,
    async captureBefore(context: ObserverContext): Promise<EvidenceRecord[]> {
      return [unsupportedRecord(context, observerId, "before")];
    },
    async captureAfter(context: ObserverContext): Promise<EvidenceRecord[]> {
      return [unsupportedRecord(context, observerId, "after")];
    }
  };
}

export function createDefaultObserverPlugins(
  observerIds: string[] = ["dom", "accessibility-tree"]
): ObserverPlugin[] {
  return observerIds.map((observerId) => {
    if (observerId === "dom") {
      return createDomObserver();
    }

    if (observerId === "accessibility-tree") {
      return createAccessibilityTreeObserver();
    }

    if (observerId === "focus") {
      return createFocusObserver();
    }

    if (observerId === "visual") {
      return createVisualObserver();
    }

    if (observerId === "network") {
      return createNetworkObserver();
    }

    if (observerId === "axe") {
      return createAxeObserver();
    }

    if (observerId === "virtual-screen-reader") {
      return createVirtualScreenReaderObserver();
    }

    if (observerId === "element-map") {
      return createElementMapObserver();
    }

    return createUnsupportedObserver(observerId);
  });
}

function getTimestamp(): string {
  return new Date().toISOString();
}

async function captureDomRecord(
  context: RuntimeObserverContext,
  phase: "before" | "after"
): Promise<EvidenceRecord> {
  if (!context.page) {
    return {
      id: `dom:${phase}:${Date.now()}`,
      runId: context.runId,
      checkpointId: context.checkpointId,
      interactionId: context.interactionId,
      observerId: "dom",
      observerVersion: "0.1.0",
      phase,
      status: "observer_error",
      timestamp: getTimestamp(),
      diagnostics: ["Missing page in observer context."]
    };
  }

  const html = await context.page.content();
  const byteLength = Buffer.byteLength(html, "utf8");
  const previousHtml = phase === "after" ? context.runtimeState?.domBeforeHtml : undefined;
  const changed = previousHtml !== undefined ? previousHtml !== html : undefined;
  const previousByteLength =
    previousHtml !== undefined ? Buffer.byteLength(previousHtml, "utf8") : undefined;
  const artifact = await maybeWriteArtifact(
    context,
    "dom",
    phase,
    "dom-snapshot",
    "html",
    "text/html",
    html
  );

  if (phase === "before") {
    context.runtimeState = {
      ...(context.runtimeState ?? {}),
      domBeforeHtml: html
    };
  }

  return {
    id: `dom:${phase}:${Date.now()}`,
    runId: context.runId,
    checkpointId: context.checkpointId,
    interactionId: context.interactionId,
    observerId: "dom",
    observerVersion: "0.1.0",
    phase,
    status: "ok",
    timestamp: getTimestamp(),
    summary:
      phase === "after" && changed !== undefined
        ? changed
          ? "Captured DOM after state with observable markup changes."
          : "Captured DOM after state with no observable markup changes."
        : `Captured DOM ${phase} state.`,
    ...(phase === "before" ? { beforeStateRef: artifact } : { afterStateRef: artifact }),
    artifacts: artifact ? [artifact] : [],
    changes:
      phase === "after" && changed !== undefined
        ? [
            {
              path: "dom.html",
              summary: changed
                ? "DOM markup changed after the interaction."
                : "DOM markup did not change after the interaction.",
              before: {
                byteLength: previousByteLength
              },
              after: {
                byteLength
              },
              impact: changed ? "major" : "none"
            }
          ]
        : undefined,
    meta: {
      byteLength,
      ...(phase === "after" && changed !== undefined
        ? {
            changed,
            previousByteLength
          }
        : {})
    }
  };
}

/**
 * Reads the tree as the run starts watching the page untouched, so the "before" capture can say
 * what changed on its own in that time, such as a live region announcing a clock's time.
 */
async function recordAccessibilityTreeWatchStart(context: RuntimeObserverContext): Promise<void> {
  const snapshotAccessibilityTree = context.page?.snapshotAccessibilityTree?.bind(context.page);
  if (!snapshotAccessibilityTree) return;
  context.runtimeState ??= {};
  try {
    context.runtimeState.accessibilityTreeWatchStart = await snapshotAccessibilityTree();
  } catch (error) {
    context.runtimeState.accessibilityTreeWatchError =
      error instanceof Error ? error.message : String(error);
  }
}

async function captureAccessibilityRecord(
  context: RuntimeObserverContext,
  phase: "before" | "after"
): Promise<EvidenceRecord> {
  const snapshotAccessibilityTree = context.page?.snapshotAccessibilityTree?.bind(context.page);

  if (!snapshotAccessibilityTree) {
    return {
      id: `accessibility-tree:${phase}:${Date.now()}`,
      runId: context.runId,
      checkpointId: context.checkpointId,
      interactionId: context.interactionId,
      observerId: "accessibility-tree",
      observerVersion: "0.3.0",
      phase,
      status: "unsupported",
      timestamp: getTimestamp(),
      diagnostics: ["Page accessibility snapshot API is unavailable."]
    };
  }

  let snapshot: unknown;

  try {
    snapshot = await snapshotAccessibilityTree();
  } catch (error) {
    return {
      id: `accessibility-tree:${phase}:${Date.now()}`,
      runId: context.runId,
      checkpointId: context.checkpointId,
      interactionId: context.interactionId,
      observerId: "accessibility-tree",
      observerVersion: "0.3.0",
      phase,
      status: "observer_error",
      timestamp: getTimestamp(),
      diagnostics: [
        error instanceof Error
          ? `Accessibility tree capture failed: ${error.message}`
          : "Accessibility tree capture failed."
      ]
    };
  }

  const content = JSON.stringify(snapshot ?? null, null, 2);
  const semanticIndex = buildAccessibilitySemanticIndex(snapshot);
  const accessibilityChanges =
    phase === "after" && context.runtimeState?.accessibilityTreeBefore !== undefined
      ? diffAccessibilityTrees(context.runtimeState.accessibilityTreeBefore, snapshot)
      : undefined;
  const accessibilityChangesWithoutInput =
    phase === "before" && context.runtimeState?.accessibilityTreeWatchStart !== undefined
      ? diffAccessibilityTrees(context.runtimeState.accessibilityTreeWatchStart, snapshot)
      : undefined;
  const watchError =
    phase === "before" ? context.runtimeState?.accessibilityTreeWatchError : undefined;
  if (phase === "before") {
    context.runtimeState = { ...(context.runtimeState ?? {}), accessibilityTreeBefore: snapshot };
  }
  const artifact = await maybeWriteArtifact(
    context,
    "accessibility-tree",
    phase,
    "accessibility-tree",
    "json",
    "application/json",
    content
  );

  return {
    id: `accessibility-tree:${phase}:${Date.now()}`,
    runId: context.runId,
    checkpointId: context.checkpointId,
    interactionId: context.interactionId,
    observerId: "accessibility-tree",
    observerVersion: "0.3.0",
    phase,
    status: "ok",
    timestamp: getTimestamp(),
    summary: accessibilityChanges
      ? `Captured accessibility tree after state; ${describeAccessibilityChanges(accessibilityChanges)}.`
      : accessibilityChangesWithoutInput
        ? `Captured accessibility tree before state; while the page was left untouched, ${describeAccessibilityChanges(accessibilityChangesWithoutInput)}.`
        : `Captured accessibility tree ${phase} state.`,
    ...(watchError
      ? {
          diagnostics: [
            `The tree could not be read as the page was left untouched, so what changed on its own before the interaction is not known: ${watchError}`
          ]
        }
      : {}),
    ...(phase === "before" ? { beforeStateRef: artifact } : { afterStateRef: artifact }),
    artifacts: artifact ? [artifact] : [],
    ...(accessibilityChanges
      ? {
          changes: accessibilityChanges.changes
            .filter((change) => change.kind === "state")
            .map((change) => ({
              path: `accessibility.${change.state}`,
              summary: `${describeNodeRef(change)} ${change.state} changed from ${String(change.before)} to ${String(change.after)}.`,
              before: change.before,
              after: change.after,
              impact: "major" as const
            }))
        }
      : {}),
    meta: {
      semanticNodeCount: semanticIndex.nodes.length,
      semanticIndexTruncated: semanticIndex.truncated,
      semanticNodes: semanticIndex.nodes,
      ...(accessibilityChanges ? { accessibilityChanges } : {}),
      ...(accessibilityChangesWithoutInput ? { accessibilityChangesWithoutInput } : {})
    }
  };
}

function describeAccessibilityChanges({ changes, truncated }: AccessibilityChanges): string {
  if (changes.length === 0) return "nothing a screen reader reports changed";
  const states = changes.filter((change) => change.kind === "state").length;
  return `${changes.length}${truncated ? "+" : ""} change${changes.length === 1 ? "" : "s"}, ${states} of them control state${states === 1 ? "" : "s"}`;
}

function describeNodeRef({ role, name }: AccessibilityNodeRef): string {
  return name ? `${role} "${name}"` : role;
}

/**
 * One node of the checkpoint's accessibility tree, whole: everything the browser says about it
 * except its links to other tree nodes. `backendDOMNodeId` and `frameId` are the DOM node it
 * belongs to and the frame holding it, which join it to what the virtual reader read in the same
 * browser session.
 */
interface AccessibilitySemanticNode {
  backendDOMNodeId: number;
  frameId?: string;
  role: string;
  name?: string;
  description?: string;
  value?: string | number;
  ignored: boolean;
  /** Chrome's own reasons for leaving an ignored node out, such as `ariaHiddenElement`. */
  ignoredReasons?: string[];
  properties: Array<{ name: string; value: unknown }>;
}

/** The tree's nodes that belong to a DOM node, in tree order, up to a size a record can carry. */
function buildAccessibilitySemanticIndex(snapshot: unknown): {
  nodes: AccessibilitySemanticNode[];
  truncated: boolean;
} {
  const maximumNodes = 5_000;
  const treeNodes = isRecord(snapshot) && Array.isArray(snapshot.nodes) ? snapshot.nodes : [];
  const nodes = treeNodes.flatMap((node): AccessibilitySemanticNode[] => {
    if (!isRecord(node) || typeof node.backendDOMNodeId !== "number") return [];
    const name = readAccessibilityValue(node.name);
    const description = readAccessibilityValue(node.description);
    const value = isRecord(node.value) ? node.value.value : undefined;
    const ignoredReasons = Array.isArray(node.ignoredReasons)
      ? node.ignoredReasons.flatMap((reason) =>
          isRecord(reason) && typeof reason.name === "string" ? [reason.name] : []
        )
      : [];
    return [
      {
        backendDOMNodeId: node.backendDOMNodeId,
        ...(typeof node.frameId === "string" ? { frameId: node.frameId } : {}),
        role: readAccessibilityValue(node.role) ?? "",
        ...(name ? { name } : {}),
        ...(description ? { description } : {}),
        ...(typeof value === "string" || typeof value === "number" ? { value } : {}),
        ignored: node.ignored === true,
        ...(ignoredReasons.length ? { ignoredReasons } : {}),
        properties: Array.isArray(node.properties)
          ? node.properties.flatMap((property) =>
              isRecord(property) && typeof property.name === "string"
                ? [{ name: property.name, value: property.value }]
                : []
            )
          : []
      }
    ];
  });
  return { nodes: nodes.slice(0, maximumNodes), truncated: nodes.length > maximumNodes };
}

function readAccessibilityValue(value: unknown): string | undefined {
  return isRecord(value) && typeof value.value === "string" ? value.value : undefined;
}

async function captureFocusRecord(
  context: RuntimeObserverContext,
  phase: "before" | "after"
): Promise<EvidenceRecord> {
  const snapshotFocusTarget = context.page?.snapshotFocusTarget?.bind(context.page);

  if (!snapshotFocusTarget) {
    return {
      id: `focus:${phase}:${Date.now()}`,
      runId: context.runId,
      checkpointId: context.checkpointId,
      interactionId: context.interactionId,
      observerId: "focus",
      observerVersion: "0.1.0",
      phase,
      status: "unsupported",
      timestamp: getTimestamp(),
      diagnostics: ["Page focus snapshot API is unavailable."]
    };
  }

  let focusTarget: unknown;

  try {
    focusTarget = await snapshotFocusTarget();
  } catch (error) {
    return {
      id: `focus:${phase}:${Date.now()}`,
      runId: context.runId,
      checkpointId: context.checkpointId,
      interactionId: context.interactionId,
      observerId: "focus",
      observerVersion: "0.1.0",
      phase,
      status: "observer_error",
      timestamp: getTimestamp(),
      diagnostics: [
        error instanceof Error
          ? `Focus target capture failed: ${error.message}`
          : "Focus target capture failed."
      ]
    };
  }

  const content = JSON.stringify(focusTarget ?? null, null, 2);
  const artifact = await maybeWriteArtifact(
    context,
    "focus",
    phase,
    "custom",
    "json",
    "application/json",
    content
  );
  const focusDescription = describeFocusTarget(focusTarget);

  return {
    id: `focus:${phase}:${Date.now()}`,
    runId: context.runId,
    checkpointId: context.checkpointId,
    interactionId: context.interactionId,
    observerId: "focus",
    observerVersion: "0.1.0",
    phase,
    status: "ok",
    timestamp: getTimestamp(),
    summary: `Captured focus ${phase} state (${focusDescription}).`,
    artifacts: artifact ? [artifact] : [],
    meta: {
      focusTarget
    }
  };
}

async function captureElementMapRecord(
  context: RuntimeObserverContext,
  phase: "before" | "after"
): Promise<EvidenceRecord> {
  const record = (fields: Pick<EvidenceRecord, "status"> & Partial<EvidenceRecord>) => ({
    id: `element-map:${phase}:${Date.now()}`,
    runId: context.runId,
    checkpointId: context.checkpointId,
    interactionId: context.interactionId,
    observerId: "element-map",
    observerVersion: "0.1.0",
    phase,
    timestamp: getTimestamp(),
    ...fields
  });
  const snapshotElementMap = context.page?.snapshotElementMap?.bind(context.page);
  if (!snapshotElementMap) {
    return record({
      status: "unsupported",
      diagnostics: ["The page cannot report its accessibility tree with element boxes."]
    });
  }
  let elementMap: unknown;
  try {
    elementMap = await snapshotElementMap();
  } catch (error) {
    return record({
      status: "observer_error",
      diagnostics: [
        `Element map capture failed: ${error instanceof Error ? error.message : String(error)}`
      ]
    });
  }
  const artifact = await maybeWriteArtifact(
    context,
    "element-map",
    phase,
    "element-map",
    "json",
    "application/json",
    JSON.stringify(elementMap, null, 2)
  );
  return record({
    status: "ok",
    summary: `Captured the headings and images ${phase} the interaction.`,
    artifacts: artifact ? [artifact] : []
  });
}

async function captureVisualRecord(
  context: RuntimeObserverContext,
  phase: "before" | "after"
): Promise<EvidenceRecord> {
  const snapshotScreenshot = context.page?.snapshotScreenshot?.bind(context.page);

  if (!snapshotScreenshot) {
    return {
      id: `visual:${phase}:${Date.now()}`,
      runId: context.runId,
      checkpointId: context.checkpointId,
      interactionId: context.interactionId,
      observerId: "visual",
      observerVersion: "0.1.0",
      phase,
      status: "unsupported",
      timestamp: getTimestamp(),
      diagnostics: ["Page screenshot API is unavailable."]
    };
  }

  let viewportScreenshot: Uint8Array;
  let fullPageScreenshot: Uint8Array;

  try {
    viewportScreenshot = await snapshotScreenshot({ fullPage: false });
    fullPageScreenshot = await snapshotScreenshot({ fullPage: true });
  } catch (error) {
    return {
      id: `visual:${phase}:${Date.now()}`,
      runId: context.runId,
      checkpointId: context.checkpointId,
      interactionId: context.interactionId,
      observerId: "visual",
      observerVersion: "0.1.0",
      phase,
      status: "observer_error",
      timestamp: getTimestamp(),
      diagnostics: [
        error instanceof Error
          ? `Screenshot capture failed: ${error.message}`
          : "Screenshot capture failed."
      ]
    };
  }

  const viewportArtifact = await maybeWriteArtifact(
    context,
    "visual",
    phase,
    "screenshot",
    "png",
    "image/png",
    viewportScreenshot,
    "viewport"
  );
  const fullPageArtifact = await maybeWriteArtifact(
    context,
    "visual",
    phase,
    "screenshot",
    "png",
    "image/png",
    fullPageScreenshot,
    "full-page"
  );

  return {
    id: `visual:${phase}:${Date.now()}`,
    runId: context.runId,
    checkpointId: context.checkpointId,
    interactionId: context.interactionId,
    observerId: "visual",
    observerVersion: "0.1.0",
    phase,
    status: "ok",
    timestamp: getTimestamp(),
    summary: `Captured viewport and full-page screenshots for the ${phase} state.`,
    ...(phase === "before"
      ? { beforeStateRef: viewportArtifact }
      : { afterStateRef: viewportArtifact }),
    artifacts: [viewportArtifact, fullPageArtifact].filter(
      (artifact): artifact is NonNullable<typeof artifact> => Boolean(artifact)
    ),
    meta: {
      viewportByteLength: viewportScreenshot.byteLength,
      fullPageByteLength: fullPageScreenshot.byteLength
    }
  };
}

const AXE_WCAG_22_A_AA_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa"];
/** axe's best-practice rules run too; they are not WCAG requirements, so their results are advisory. */
const AXE_RULE_TAGS = [...AXE_WCAG_22_A_AA_TAGS, "best-practice"];
/**
 * axe switches off its experimental rules by default. The ones filed under a WCAG A/AA criterion
 * run too and block a release like any other WCAG rule (owner's decision, 2026-10-17).
 */
const AXE_EXPERIMENTAL_RULE_TAGS = AXE_WCAG_22_A_AA_TAGS;

/** An axe rule is advisory only when axe files it as best practice and under no WCAG criterion. */
export function isAdvisoryAxeRule(tags: readonly unknown[]): boolean {
  const names = tags.map(String);
  return (
    names.includes("best-practice") && !names.some((tag) => AXE_WCAG_22_A_AA_TAGS.includes(tag))
  );
}

function isAdvisoryRule(rule: unknown): boolean {
  return isAdvisoryAxeRule(isRecord(rule) && Array.isArray(rule.tags) ? rule.tags : []);
}

function splitAdvisory(value: unknown): { blocking: unknown[]; advisory: unknown[] } {
  const rules = Array.isArray(value) ? value : [];
  return {
    blocking: rules.filter((rule) => !isAdvisoryRule(rule)),
    advisory: rules.filter(isAdvisoryRule)
  };
}

async function captureAxeRecord(
  context: RuntimeObserverContext,
  phase: "before" | "after"
): Promise<EvidenceRecord> {
  const runAxeAnalysis = context.page?.runAxeAnalysis?.bind(context.page);

  if (!runAxeAnalysis) {
    return {
      id: `axe:${phase}:${Date.now()}`,
      runId: context.runId,
      checkpointId: context.checkpointId,
      interactionId: context.interactionId,
      observerId: "axe",
      observerVersion: "0.2.0",
      phase,
      status: "unsupported",
      timestamp: getTimestamp(),
      diagnostics: ["Pinned axe 4.14 analysis API is unavailable."]
    };
  }

  try {
    const result = await runAxeAnalysis({
      tags: AXE_RULE_TAGS,
      experimentalTags: AXE_EXPERIMENTAL_RULE_TAGS
    });
    const normalized = isRecord(result) ? result : {};
    const violationGroups = splitAdvisory(normalized.violations);
    const violations = violationGroups.blocking.length;
    const passes = arrayLength(normalized.passes);
    const incompleteGroups = splitAdvisory(normalized.incomplete);
    const incomplete = incompleteGroups.blocking.length;
    const inapplicable = arrayLength(normalized.inapplicable);
    const violationRuleIds = readRuleIds(violationGroups.blocking);
    const violationImpacts = readRuleImpacts(violationGroups.blocking);
    const advisoryRuleIds = readRuleIds(violationGroups.advisory);
    const incompleteRuleIds = readRuleIds(incompleteGroups.blocking);
    const evaluatedRuleIds = [
      ...new Set([
        ...readRuleIds(normalized.violations),
        ...readRuleIds(normalized.passes),
        ...readRuleIds(normalized.incomplete),
        ...readRuleIds(normalized.inapplicable)
      ])
    ].sort();
    // Frames whose pages are outside the allowed origins, left out of the analysis.
    const framesNotChecked = Array.isArray(normalized.framesNotChecked)
      ? normalized.framesNotChecked
      : [];
    const artifact = await maybeWriteArtifact(
      context,
      "axe",
      phase,
      "axe-result",
      "json",
      "application/json",
      JSON.stringify(result, null, 2)
    );

    return {
      id: `axe:${phase}:${Date.now()}`,
      runId: context.runId,
      checkpointId: context.checkpointId,
      interactionId: context.interactionId,
      observerId: "axe",
      observerVersion: "0.2.0",
      phase,
      status: "ok",
      timestamp: getTimestamp(),
      summary: `axe 4.14 found ${violations} violations, ${advisoryRuleIds.length} advisory best-practice results, ${passes} passes, and ${incomplete} incomplete results in the ${phase} state.`,
      ...(phase === "before" ? { beforeStateRef: artifact } : { afterStateRef: artifact }),
      artifacts: artifact ? [artifact] : [],
      meta: {
        engineVersion: readNestedString(normalized, "testEngine", "version"),
        ruleSelection: {
          type: "tag",
          values: AXE_RULE_TAGS,
          experimentalTags: AXE_EXPERIMENTAL_RULE_TAGS
        },
        explicitlyDisabledRuleIds: [],
        violations,
        passes,
        incomplete,
        inapplicable,
        violationRuleIds,
        violationImpacts,
        advisoryRuleIds,
        incompleteRuleIds,
        evaluatedRuleIds,
        ...(framesNotChecked.length ? { framesNotChecked } : {})
      }
    };
  } catch (error) {
    return {
      id: `axe:${phase}:${Date.now()}`,
      runId: context.runId,
      checkpointId: context.checkpointId,
      interactionId: context.interactionId,
      observerId: "axe",
      observerVersion: "0.2.0",
      phase,
      status: "observer_error",
      timestamp: getTimestamp(),
      diagnostics: [
        error instanceof Error ? `axe analysis failed: ${error.message}` : "axe analysis failed."
      ]
    };
  }
}

/** The transcript's live-region announcements; a transcript from before they were recorded has none. */
function readLiveRegionAnnouncements(
  transcript: Record<string, unknown>
): LiveRegionAnnouncement[] {
  return Array.isArray(transcript.liveRegionAnnouncements)
    ? (transcript.liveRegionAnnouncements as LiveRegionAnnouncement[])
    : [];
}

function arrayLength(value: unknown): number {
  return Array.isArray(value) ? value.length : 0;
}

function readRuleIds(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.flatMap((entry) =>
    isRecord(entry) && typeof entry.id === "string" ? [entry.id] : []
  );
}

/** Each rule's impact as axe gives it (`minor` to `critical`), by rule id. */
function readRuleImpacts(value: unknown): Record<string, string> {
  return Object.fromEntries(
    (Array.isArray(value) ? value : []).flatMap((entry) =>
      isRecord(entry) && typeof entry.id === "string" && typeof entry.impact === "string"
        ? [[entry.id, entry.impact]]
        : []
    )
  );
}

function readNestedString(
  value: Record<string, unknown>,
  property: string,
  nestedProperty: string
): string | undefined {
  const nested = value[property];
  return isRecord(nested) && typeof nested[nestedProperty] === "string"
    ? nested[nestedProperty]
    : undefined;
}

async function recordVirtualScreenReaderBaseline(context: RuntimeObserverContext): Promise<void> {
  const snapshotTranscript = context.page?.snapshotVirtualScreenReaderTranscript?.bind(
    context.page
  );
  if (!snapshotTranscript) return;
  try {
    // A screen reader hears a live region only while it runs, so it listens before the interaction.
    await context.page?.listenVirtualScreenReader?.();
    const transcript = await snapshotTranscript();
    if (isRecord(transcript) && Array.isArray(transcript.entries)) {
      context.runtimeState ??= {};
      context.runtimeState.virtualScreenReaderBaselineEntryCount =
        transcript.entries.filter(isRecord).length;
      context.runtimeState.virtualScreenReaderBaselineLiveCount =
        readLiveRegionAnnouncements(transcript).length;
    }
  } catch {
    // The capture reads the transcript again and records what went wrong as its evidence; a
    // setup that threw instead would fail the whole run before any evidence was captured.
  }
}

async function captureVirtualScreenReaderRecord(
  context: RuntimeObserverContext,
  phase: "before" | "after"
): Promise<EvidenceRecord> {
  const snapshotTranscript = context.page?.snapshotVirtualScreenReaderTranscript?.bind(
    context.page
  );

  if (!snapshotTranscript) {
    return unsupportedVirtualScreenReaderRecord(context, phase);
  }

  try {
    const transcript = await snapshotTranscript();
    if (!isRecord(transcript) || !Array.isArray(transcript.entries)) {
      throw new Error("Transcript snapshot did not contain an entries array.");
    }

    const entries = transcript.entries.filter(isRecord);
    const entryCount = entries.length;
    const previousEntryCount =
      phase === "after" ? (context.runtimeState?.virtualScreenReaderBaselineEntryCount ?? 0) : 0;
    const newEntries = entries.slice(previousEntryCount);
    const focusMovedCount = newEntries.filter((entry) => entry.focusMoved === true).length;
    const lastEntry = newEntries.at(-1);
    // Before the interaction, what the reader heard since it began listening came from the page on
    // its own; after it, what it heard since the "before" capture may be the interaction's response.
    const liveRegionAnnouncements = readLiveRegionAnnouncements(transcript);
    const heard = liveRegionAnnouncements.slice(
      context.runtimeState?.virtualScreenReaderBaselineLiveCount ?? 0
    );
    if (phase === "before") {
      context.runtimeState ??= {};
      context.runtimeState.virtualScreenReaderBaselineLiveCount = liveRegionAnnouncements.length;
    }

    const jsonArtifact = await maybeWriteArtifact(
      context,
      "virtual-screen-reader",
      phase,
      "screen-reader-log",
      "json",
      "application/json",
      JSON.stringify(transcript, null, 2),
      "transcript-json"
    );
    const textArtifact = await maybeWriteArtifact(
      context,
      "virtual-screen-reader",
      phase,
      "screen-reader-log",
      "txt",
      "text/plain",
      renderVirtualScreenReaderTranscript(transcript),
      "transcript-text"
    );
    const artifacts = [jsonArtifact, textArtifact].filter(
      (artifact): artifact is NonNullable<typeof artifact> => Boolean(artifact)
    );

    return {
      id: `virtual-screen-reader:${phase}:${Date.now()}`,
      runId: context.runId,
      checkpointId: context.checkpointId,
      interactionId: context.interactionId,
      observerId: "virtual-screen-reader",
      observerVersion: "0.3.0",
      phase,
      status: "ok",
      timestamp: getTimestamp(),
      summary:
        phase === "before"
          ? `Captured the virtual screen-reader transcript baseline with ${entryCount} existing entries${heard.length > 0 ? `; live regions announced ${heard.length} update${heard.length === 1 ? "" : "s"} on their own before the interaction` : ""}.`
          : focusMovedCount === 0
            ? `Captured ${newEntries.length} new virtual screen-reader transcript entr${newEntries.length === 1 ? "y" : "ies"}; no entry moved DOM focus.`
            : `Captured ${newEntries.length} new virtual screen-reader transcript entr${newEntries.length === 1 ? "y" : "ies"}; ${focusMovedCount} moved DOM focus.`,
      ...(phase === "before" ? { beforeStateRef: jsonArtifact } : { afterStateRef: jsonArtifact }),
      rawRef: jsonArtifact,
      artifacts,
      meta: {
        engine: readString(transcript.engine),
        engineVersion: readString(transcript.engineVersion),
        mode: readString(transcript.mode),
        fidelity: readString(transcript.fidelity),
        physicalAssistiveTechnology: transcript.physicalAssistiveTechnology === true,
        entryCount,
        newEntryCount: newEntries.length,
        focusMovedCount,
        lastAnnouncement: readString(lastEntry?.announcement),
        lastCommand: readString(lastEntry?.command),
        lastItem: isRecord(lastEntry?.item) ? lastEntry.item : undefined,
        ...(phase === "before"
          ? { liveRegionAnnouncementsWithoutInput: heard }
          : { newLiveRegionAnnouncements: heard })
      }
    };
  } catch (error) {
    return {
      id: `virtual-screen-reader:${phase}:${Date.now()}`,
      runId: context.runId,
      checkpointId: context.checkpointId,
      interactionId: context.interactionId,
      observerId: "virtual-screen-reader",
      observerVersion: "0.3.0",
      phase,
      status: "observer_error",
      timestamp: getTimestamp(),
      diagnostics: [
        error instanceof Error
          ? `Virtual screen-reader transcript capture failed: ${error.message}`
          : "Virtual screen-reader transcript capture failed."
      ]
    };
  }
}

function unsupportedVirtualScreenReaderRecord(
  context: RuntimeObserverContext,
  phase: "before" | "after"
): EvidenceRecord {
  return {
    id: `virtual-screen-reader:${phase}:${Date.now()}`,
    runId: context.runId,
    checkpointId: context.checkpointId,
    interactionId: context.interactionId,
    observerId: "virtual-screen-reader",
    observerVersion: "0.3.0",
    phase,
    status: "unsupported",
    timestamp: getTimestamp(),
    diagnostics: ["No portable virtual screen-reader driver was attached to this Playwright run."]
  };
}

function renderVirtualScreenReaderTranscript(transcript: Record<string, unknown>): string {
  const entries = Array.isArray(transcript.entries) ? transcript.entries.filter(isRecord) : [];
  const lines = [
    "AEE portable virtual screen-reader transcript",
    "Fidelity: semantic simulation; not VoiceOver, NVDA, or another physical assistive technology.",
    `Page: ${readString(transcript.pageUrl) ?? "unknown"}`,
    `Mode: ${readString(transcript.mode) ?? "unknown"}`,
    READER_NOTES_LEGEND,
    ""
  ];

  if (entries.length === 0) {
    lines.push("No commands recorded.");
  } else {
    for (const [index, entry] of entries.entries()) {
      const sequence = typeof entry.sequence === "number" ? entry.sequence : index + 1;
      const command = readString(entry.command) ?? "unknown-command";
      const announcement = readString(entry.announcement) ?? "";
      const focusBefore = focusPlace(readerFocusOf(entry.domFocusBefore));
      const focusAfter = focusPlace(readerFocusOf(entry.domFocusAfter));
      lines.push(
        ...frameNotes({
          framesLeft: readFrameCrossings(entry.framesLeft),
          framesEntered: readFrameCrossings(entry.framesEntered)
        })
      );
      lines.push(`${sequence}. ${command}: ${announcement}`);
      lines.push(
        `   DOM focus: ${focusBefore} -> ${focusAfter}; moved: ${entry.focusMoved === true ? "yes" : "no"}`
      );
      lines.push(...frameNotReadNotes(readFrameNotRead(entry)));
    }
  }

  return `${lines.join("\n")}\n`;
}

function readFrameNotRead(entry: Record<string, unknown>): Parameters<typeof frameNotReadNotes>[0] {
  const item = isRecord(entry.item) ? entry.item : {};
  const unread = isRecord(entry.frameNotRead) ? entry.frameNotRead : undefined;
  const url = readString(unread?.url);
  const reason = readString(unread?.reason);
  return {
    item: { name: readString(item.name), nodePath: readString(item.nodePath) },
    ...(url && reason ? { frameNotRead: { url, reason } } : {})
  };
}

function readFrameCrossings(value: unknown): ReaderFrameCrossing[] {
  return (Array.isArray(value) ? value.filter(isRecord) : []).map((frame) => {
    const name = readString(frame.name);
    return {
      ...(name ? { name } : {}),
      framePath: Array.isArray(frame.framePath)
        ? frame.framePath.filter((step): step is string => typeof step === "string")
        : []
    };
  });
}

function readString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

async function captureNetworkRecord(
  context: RuntimeObserverContext,
  phase: "before" | "after"
): Promise<EvidenceRecord> {
  const snapshotNetworkLog = context.page?.snapshotNetworkLog?.bind(context.page);

  if (!snapshotNetworkLog) {
    return {
      id: `network:${phase}:${Date.now()}`,
      runId: context.runId,
      checkpointId: context.checkpointId,
      interactionId: context.interactionId,
      observerId: "network",
      observerVersion: "0.1.0",
      phase,
      status: "unsupported",
      timestamp: getTimestamp(),
      diagnostics: ["Page network log API is unavailable."]
    };
  }

  let networkLog: unknown;

  try {
    networkLog = await snapshotNetworkLog();
  } catch (error) {
    return {
      id: `network:${phase}:${Date.now()}`,
      runId: context.runId,
      checkpointId: context.checkpointId,
      interactionId: context.interactionId,
      observerId: "network",
      observerVersion: "0.1.0",
      phase,
      status: "observer_error",
      timestamp: getTimestamp(),
      diagnostics: [
        error instanceof Error
          ? `Network log capture failed: ${error.message}`
          : "Network log capture failed."
      ]
    };
  }

  const sanitizedNetworkLog = sanitizeNetworkLog(networkLog);
  const content = JSON.stringify(sanitizedNetworkLog, null, 2);
  const artifact = await maybeWriteArtifact(
    context,
    "network",
    phase,
    "network-log",
    "json",
    "application/json",
    content
  );
  const summary = summarizeNetworkLog(sanitizedNetworkLog);
  const previousSummary =
    phase === "after" ? context.runtimeState?.networkBeforeSummary : undefined;
  const deltaSummary =
    phase === "after" ? summarizeNetworkDelta(previousSummary, summary) : undefined;

  if (phase === "before") {
    context.runtimeState = {
      ...(context.runtimeState ?? {}),
      networkBeforeSummary: summary
    };
  }

  return {
    id: `network:${phase}:${Date.now()}`,
    runId: context.runId,
    checkpointId: context.checkpointId,
    interactionId: context.interactionId,
    observerId: "network",
    observerVersion: "0.1.0",
    phase,
    status: "ok",
    timestamp: getTimestamp(),
    summary:
      phase === "after"
        ? formatAfterNetworkSummary(summary, deltaSummary)
        : formatBeforeNetworkSummary(summary),
    ...(phase === "before" ? { beforeStateRef: artifact } : { afterStateRef: artifact }),
    artifacts: artifact ? [artifact] : [],
    changes: deltaSummary
      ? [
          {
            path: "network.events",
            summary: formatNetworkChangeSummary(deltaSummary),
            before: {
              eventCount: previousSummary?.eventCount ?? 0,
              interestingEventCount: previousSummary?.interestingEventCount ?? 0
            },
            after: {
              eventCount: summary.eventCount,
              interestingEventCount: summary.interestingEventCount
            },
            impact: deltaSummary.interestingEventCount > 0 ? "major" : "none"
          }
        ]
      : undefined,
    meta: {
      eventCount: summary.eventCount,
      interestingEventCount: summary.interestingEventCount,
      filteredNoiseCount: summary.filteredNoiseCount,
      requestCount: summary.requestCount,
      responseCount: summary.responseCount,
      matchedResponseCount: summary.matchedResponseCount,
      unmatchedRequestCount: summary.unmatchedRequestCount,
      unmatchedResponseCount: summary.unmatchedResponseCount,
      interestingUrls: summary.interestingUrls,
      ...(deltaSummary
        ? {
            newEventCount: deltaSummary.eventCount,
            newInterestingEventCount: deltaSummary.interestingEventCount,
            newFilteredNoiseCount: deltaSummary.filteredNoiseCount,
            newRequestCount: deltaSummary.requestCount,
            newResponseCount: deltaSummary.responseCount,
            newMatchedResponseCount: deltaSummary.matchedResponseCount,
            newUnmatchedRequestCount: deltaSummary.unmatchedRequestCount,
            newUnmatchedResponseCount: deltaSummary.unmatchedResponseCount,
            newInterestingUrls: deltaSummary.interestingUrls
          }
        : {})
    }
  };
}

function sanitizeNetworkLog(networkLog: unknown): Array<Record<string, unknown>> {
  if (!Array.isArray(networkLog)) {
    return [];
  }

  return networkLog
    .map((event) => sanitizeNetworkEvent(event))
    .filter((event): event is Record<string, unknown> => Boolean(event));
}

function sanitizeNetworkEvent(event: unknown): Record<string, unknown> | undefined {
  if (!isRecord(event)) {
    return undefined;
  }

  const sanitized: Record<string, unknown> = {};
  copyStringField(event, sanitized, "kind");
  copyStringOrNumberField(event, sanitized, "requestId");
  copyStringField(event, sanitized, "method");
  copyStringField(event, sanitized, "resourceType");
  copyStringField(event, sanitized, "timestamp");
  copyNumberField(event, sanitized, "status");
  copyStringField(event, sanitized, "statusText");
  copyBooleanField(event, sanitized, "ok");
  copyBooleanField(event, sanitized, "fromServiceWorker");

  if (typeof event.url === "string") {
    sanitized.url = redactUrl(event.url);
  }

  if (isRecord(event.headers)) {
    sanitized.headers = Object.fromEntries(
      Object.keys(event.headers).map((name) => [name, "[REDACTED]"])
    );
  }

  if (event.postData !== undefined) {
    sanitized.postData = event.postData === null ? null : "[REDACTED]";
  }

  return sanitized;
}

function copyStringField(
  source: Record<string, unknown>,
  target: Record<string, unknown>,
  field: string
): void {
  if (typeof source[field] === "string") {
    target[field] = source[field];
  }
}

function copyNumberField(
  source: Record<string, unknown>,
  target: Record<string, unknown>,
  field: string
): void {
  if (typeof source[field] === "number" && Number.isFinite(source[field])) {
    target[field] = source[field];
  }
}

function copyStringOrNumberField(
  source: Record<string, unknown>,
  target: Record<string, unknown>,
  field: string
): void {
  if (typeof source[field] === "string") {
    target[field] = source[field];
  } else {
    copyNumberField(source, target, field);
  }
}

function copyBooleanField(
  source: Record<string, unknown>,
  target: Record<string, unknown>,
  field: string
): void {
  if (typeof source[field] === "boolean") {
    target[field] = source[field];
  }
}

async function setupNetworkTracking(context: RuntimeObserverContext): Promise<void> {
  const setupTracking = context.page?.setupNetworkTracking?.bind(context.page);

  if (!setupTracking) {
    return;
  }

  await setupTracking();
}

async function teardownNetworkTracking(context: RuntimeObserverContext): Promise<void> {
  const teardownTracking = context.page?.teardownNetworkTracking?.bind(context.page);

  if (!teardownTracking) {
    return;
  }

  await teardownTracking();
}

async function maybeWriteArtifact(
  context: RuntimeObserverContext,
  observerId: string,
  phase: "before" | "after",
  kind: ArtifactKind,
  extension: string,
  mediaType: string,
  content: string | Uint8Array,
  label?: string
) {
  if (!context.artifactDir) {
    return undefined;
  }

  await mkdir(context.artifactDir, { recursive: true });
  const identity = label ? `${observerId}-${label}-${phase}` : `${observerId}-${phase}`;
  const filename = `${identity}.${extension}`;
  const targetPath = path.join(context.artifactDir, filename);
  await writeFile(targetPath, content);

  return {
    id: `${identity}:artifact`,
    kind,
    path: targetPath,
    mediaType
  };
}

function summarizeNetworkLog(networkLog: unknown): NetworkLogSummary {
  const events = Array.isArray(networkLog)
    ? networkLog
        .map((event) => normalizeNetworkEvent(event))
        .filter((event): event is NetworkEventRecord => Boolean(event))
    : [];

  return summarizeNormalizedNetworkEvents(events);
}

function summarizeNetworkDelta(
  previousSummary: NetworkLogSummary | undefined,
  currentSummary: NetworkLogSummary
): NetworkLogSummary {
  const previousCount = previousSummary?.events.length ?? 0;
  const deltaEvents =
    currentSummary.events.length >= previousCount
      ? currentSummary.events.slice(previousCount)
      : currentSummary.events;

  return summarizeNormalizedNetworkEvents(deltaEvents);
}

function summarizeNormalizedNetworkEvents(events: NetworkEventRecord[]): NetworkLogSummary {
  let interestingEventCount = 0;
  let filteredNoiseCount = 0;
  let requestCount = 0;
  let responseCount = 0;
  let matchedResponseCount = 0;
  let unmatchedResponseCount = 0;
  const interestingUrls = new Set<string>();
  const pendingRequests = new Map<string, number>();

  for (const event of events) {
    if (event.noise) {
      filteredNoiseCount += 1;
      continue;
    }

    interestingEventCount += 1;
    interestingUrls.add(event.url);

    const correlationKey = getNetworkCorrelationKey(event);

    if (event.kind === "request") {
      requestCount += 1;
      pendingRequests.set(correlationKey, (pendingRequests.get(correlationKey) ?? 0) + 1);
      continue;
    }

    responseCount += 1;
    const outstanding = pendingRequests.get(correlationKey) ?? 0;

    if (outstanding > 0) {
      matchedResponseCount += 1;
      pendingRequests.set(correlationKey, outstanding - 1);
    } else {
      unmatchedResponseCount += 1;
    }
  }

  const unmatchedRequestCount = [...pendingRequests.values()].reduce(
    (total, count) => total + count,
    0
  );

  return {
    events,
    eventCount: events.length,
    interestingEventCount,
    filteredNoiseCount,
    requestCount,
    responseCount,
    matchedResponseCount,
    unmatchedRequestCount,
    unmatchedResponseCount,
    interestingUrls: [...interestingUrls].slice(0, 5)
  };
}

function normalizeNetworkEvent(event: unknown): NetworkEventRecord | undefined {
  if (!isRecord(event)) {
    return undefined;
  }

  const kind = event.kind;
  const url = event.url;

  if ((kind !== "request" && kind !== "response") || typeof url !== "string") {
    return undefined;
  }

  return {
    kind,
    url,
    method: typeof event.method === "string" ? event.method : undefined,
    status: typeof event.status === "number" ? event.status : undefined,
    ok: typeof event.ok === "boolean" ? event.ok : undefined,
    resourceType: typeof event.resourceType === "string" ? event.resourceType : undefined,
    timestamp: typeof event.timestamp === "string" ? event.timestamp : undefined,
    requestId: typeof event.requestId === "number" ? event.requestId : undefined,
    noise: isNetworkNoiseUrl(url)
  };
}

function isNetworkNoiseUrl(url: string): boolean {
  const normalizedUrl = url.trimStart().toLowerCase();

  return (
    normalizedUrl.startsWith("data:") ||
    normalizedUrl.startsWith("about:") ||
    normalizedUrl.startsWith("blob:") ||
    normalizedUrl.startsWith("javascript:") ||
    normalizedUrl.startsWith("vbscript:") ||
    normalizedUrl.startsWith("chrome:") ||
    normalizedUrl.startsWith("chrome-extension:") ||
    normalizedUrl.startsWith("devtools:")
  );
}

function getNetworkCorrelationKey(event: NetworkEventRecord): string {
  if (typeof event.requestId === "number") {
    return `request-id:${event.requestId}`;
  }

  return `${event.method ?? "UNKNOWN"} ${event.url}`;
}

function formatBeforeNetworkSummary(summary: NetworkLogSummary): string {
  return `Captured ${summary.eventCount} network events before state (${summary.interestingEventCount} interesting, ${summary.filteredNoiseCount} filtered as noise).`;
}

function formatAfterNetworkSummary(
  summary: NetworkLogSummary,
  deltaSummary: NetworkLogSummary | undefined
): string {
  if (!deltaSummary) {
    return `Captured ${summary.eventCount} network events after state (${summary.interestingEventCount} interesting, ${summary.filteredNoiseCount} filtered as noise).`;
  }

  return `Captured ${summary.eventCount} network events after state; ${formatNetworkDeltaSummary(deltaSummary)}.`;
}

function formatNetworkChangeSummary(deltaSummary: NetworkLogSummary): string {
  if (deltaSummary.interestingEventCount === 0) {
    if (deltaSummary.filteredNoiseCount > 0) {
      return `Observed ${deltaSummary.filteredNoiseCount} new network events, but all were filtered as noise.`;
    }

    return "No new network activity was observed around the interaction.";
  }

  return formatNetworkDeltaSummary(deltaSummary);
}

function formatNetworkDeltaSummary(deltaSummary: NetworkLogSummary): string {
  const urlSuffix =
    deltaSummary.interestingUrls.length > 0
      ? ` URLs: ${deltaSummary.interestingUrls.join(", ")}.`
      : "";

  return `Observed ${deltaSummary.interestingEventCount} new interesting network events (${deltaSummary.requestCount} request${deltaSummary.requestCount === 1 ? "" : "s"}, ${deltaSummary.responseCount} response${deltaSummary.responseCount === 1 ? "" : "s"}, ${deltaSummary.matchedResponseCount} matched pair${deltaSummary.matchedResponseCount === 1 ? "" : "s"}, ${deltaSummary.filteredNoiseCount} filtered).${urlSuffix}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function describeFocusTarget(focusTarget: unknown): string {
  if (!isRecord(focusTarget)) {
    return "no focused element";
  }

  const tagName = typeof focusTarget.tagName === "string" ? focusTarget.tagName : "unknown";
  const id =
    typeof focusTarget.id === "string" && focusTarget.id.length > 0
      ? `#${focusTarget.id}`
      : undefined;
  const role =
    typeof focusTarget.role === "string" && focusTarget.role.length > 0
      ? `role=${focusTarget.role}`
      : undefined;
  const name =
    typeof focusTarget.name === "string" && focusTarget.name.length > 0
      ? `"${focusTarget.name}"`
      : undefined;

  return [tagName, id, role, name].filter(Boolean).join(" ");
}

function unsupportedRecord(
  context: ObserverContext,
  observerId: string,
  phase: "before" | "after"
): EvidenceRecord {
  return {
    id: `${observerId}:${phase}:${Date.now()}`,
    runId: context.runId,
    checkpointId: context.checkpointId,
    interactionId: context.interactionId,
    observerId,
    observerVersion: "0.1.0",
    phase,
    status: "unsupported",
    timestamp: new Date().toISOString(),
    diagnostics: ["Observer scaffold only. Real capture not implemented yet."]
  };
}
