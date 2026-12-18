# Playwright Integration

`@aee/playwright` provides a small bridge from a Playwright `page` into the shared AEE execution pipeline.

The package currently resolves through this repository's npm workspace and has not yet been published to a package registry.

## What it does

- Builds a checkpoint and interaction for the current page
- Runs the selected observers before and after the interaction, or once when there is none to perform
- Produces evidence bundles, judgments, findings, and report artifacts
- Optionally writes `run.json`, `bundle.json`, and reporter output to disk

## Minimal example

```ts
import { test } from "@playwright/test";
import { runAeeOnPage } from "@aee/playwright";

test("collect accessibility evidence for the home page", async ({ page }) => {
  await page.goto("https://example.com");

  const result = await runAeeOnPage({
    page,
    projectRoot: process.cwd(),
    outputDir: "aee-output",
    observers: ["dom", "accessibility-tree"],
    judges: ["structure", "release"],
    checkpointName: "home-page",
    interaction: {
      kind: "custom",
      actor: "test",
      target: {
        role: "document",
        name: "Example home page"
      }
    }
  });

  console.log(result.reporterFiles);
});
```

## Interaction example

`runAeeOnPage(...)` can also bracket a real interaction between the `before` and `after` observer phases.

```ts
await page.focus("#first");

await runAeeOnPage({
  page,
  projectRoot: process.cwd(),
  observers: ["focus", "dom"],
  judges: ["keyboard", "release"],
  interaction: {
    kind: "tab",
    actor: "test"
  },
  async performInteraction({ page }) {
    await page.keyboard.press("Tab");
  }
});
```

## Role-aware keyboard matrix

The scenario author chooses every action. AEE does not infer which controls or keys to test. For an authored action, the keyboard judge uses the focused element's role, native element type, composite role, and orientation to select a bounded deterministic check.

| Context                                  | Evaluated authored keys | Deterministic evidence check                                                                                                  |
| ---------------------------------------- | ----------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Button                                   | Enter, Space            | An observable response follows activation (see [What counts as a response](#what-counts-as-a-response))                       |
| Link                                     | Enter                   | An observable response follows activation; Space remains `unknown`                                                            |
| Checkbox, radio, switch                  | Space                   | An observable response follows activation                                                                                     |
| Menu item                                | Enter, Space            | An observable response follows activation                                                                                     |
| Manually activated tab                   | Enter, Space            | An observable response follows activation; an already selected tab remains `unknown` without a more specific expected outcome |
| Horizontal tablist or menubar            | Left, Right, Home, End  | Focus stays within peer items and moves in the requested direction or to the requested endpoint                               |
| Vertical tablist, listbox, menu, or tree | Up, Down, Home, End     | Focus stays within peer items and moves in the requested direction or to the requested endpoint                               |
| Radiogroup                               | Left, Right, Up, Down   | Focus stays within the radio group and moves in the requested direction                                                       |
| Grid                                     | Left, Right, Up, Down   | Focus stays within grid cells and moves in the requested direction                                                            |

The matrix follows the keyboard conventions in the [WAI-ARIA Authoring Practices keyboard interface guidance](https://www.w3.org/WAI/ARIA/apg/practices/keyboard-interface/) and the applicable [button](https://www.w3.org/WAI/ARIA/apg/patterns/button/), [tabs](https://www.w3.org/WAI/ARIA/apg/patterns/tabs/), and [listbox](https://www.w3.org/WAI/ARIA/apg/patterns/listbox/) patterns. Authoring a role does not implement its keyboard behavior; the evidence verifies what the page actually did. Optional pattern keys such as Home and End are evaluated only when the user authors them.

Context-dependent behavior remains explicit. For example, Space selection in a listbox depends on its selection model, and Left/Right on a tree can expand, collapse, or move focus. These combinations return `unknown` unless the scenario supplies a specific outcome assertion.

## What counts as a response

The keyboard and change-response judges decide whether a press (Enter, Space, a click or a submit) did something from what a keyboard or screen-reader user can perceive, as the browser and Guidepup's virtual screen reader report it:

- the pressed control's state in Chrome's accessibility tree changed: checked, expanded, pressed, selected, its value or its name, or it left the page. A key press acts on the element that had focus; a click on its target, found by role and name;
- the same for anything the control names with `aria-controls`, such as the panel a disclosure opens;
- focus moved, except where a click or submit puts it by itself. A click focuses the clicked control ([HTML's focusing steps](https://html.spec.whatwg.org/multipage/interaction.html#focusing-steps), run with focus trigger "click" on a [click focusable](https://html.spec.whatwg.org/multipage/interaction.html#click-focusable) area), and Chrome moves focus to the page itself when what was clicked cannot take focus. Neither is the control responding, so a dead button that is clicked does not pass because the click focused it. Focus moving anywhere else, such as into the dialog the click opened or onto another control, still counts. Where focus landed is read from Chrome's accessibility tree: the node for the focus observer's element (`accessibilityFocus`), or else the tree's focused node. Without either, focus a click moved is not counted, and the judgment says why;
- Guidepup's virtual screen reader announced a live-region update, as a status message does ([WCAG 4.1.3](https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html)), from a live region that was not already announcing on its own (see [A live region that announces on its own](#a-live-region-that-announces-on-its-own)). The reader listens through the press only when the `virtual-screen-reader` observer runs with a reader; the keyboard lane of `runInputComparison` always has one;
- network activity.

The page's markup is compared too, and kept in the record as supporting evidence only. It never decides: Space on a native checkbox ticks it without changing the markup, and a clock or an injected script changes the markup while a dead button does nothing.

### A live region that announces on its own

A live region can announce without anyone touching the page: a clock, a ticker, a "3 people are typing" line. Content that updates by itself is not a status message ([WCAG 2.2.2](https://www.w3.org/WAI/WCAG22/Understanding/pause-stop-hide.html) calls it auto-updating), so its announcement after a press does not show that the press did anything. No test tool tells the two apart for us: Firefox reports whether a live-region change came from user input (`event-from-input`), but Chrome does not expose that to test tools, and the W3C's [ARIA-AT](https://github.com/w3c/aria-at-automation-harness) screen-reader harness only waits for speech to settle before a command.

So AEE watches first, as a control period. While the reader listens, the run leaves the page untouched for `policy.capture.watchWithoutInputMs` (1.5 seconds by default) before every press, then:

- the reader's "before" record lists what it heard from the page then (`meta.liveRegionAnnouncementsWithoutInput`), and the "after" record only what it heard after the "before" capture (`meta.newLiveRegionAnnouncements`);
- the accessibility tree's "before" record lists what changed in Chrome's tree on its own in that time (`meta.accessibilityChangesWithoutInput`), and each comparison names the live regions its changes are in (`liveRegions`): the nearest node Chrome gives a `live` property of polite or assertive, with its text.

Each announcement after the press is placed in the changed live region whose name or text holds its words, since Guidepup's reader does not say which region spoke. It is not counted as the press's response when that region also changed on its own during the watch, or when Chrome's tree cannot place it and the reader heard the page announce on its own. The judges name it and say why. A status message from a region that was quiet during the watch still counts, even while a clock ticks beside it. With nothing else changing, a dead button on a page with a ticking clock is `unknown`, not a pass.

What it cannot catch: a region that announces less often than the watch lasts (a ticker every 10 seconds) looks quiet and its announcement still counts, so set `watchWithoutInputMs` longer for such a page. The watch runs only when the `virtual-screen-reader` observer listens, since otherwise no announcement is judged; it adds its length to every such press.

A press with none of these responses fails only when the accessibility tree was compared and nothing in it changed. When something else in the tree changed, such as a ticking clock or a paragraph that is not a live region, the judges return `unknown` and name what changed: it may be the press's doing, but nothing ties it to the press. Without the `accessibility-tree` observer the judges cannot tell, and also return `unknown`.

## Keyboard activation example

The keyboard judge evaluates supported `enter` and `space` activation when focus evidence identifies the control and the accessibility tree is captured before and after.

```ts
await page.focus("#save");

await runAeeOnPage({
  page,
  projectRoot: process.cwd(),
  observers: ["focus", "dom", "accessibility-tree"],
  judges: ["keyboard", "release"],
  interaction: {
    kind: "enter",
    actor: "test",
    target: {
      role: "button",
      name: "Save"
    }
  },
  async performInteraction({ page }) {
    await page.keyboard.press("Enter");
  }
});
```

## Composite navigation example

The keyboard judge can evaluate role- and orientation-aware roving-focus navigation in detectable composite widgets such as tablists.

```ts
await page.focus("#tab-overview");

await runAeeOnPage({
  page,
  projectRoot: process.cwd(),
  observers: ["focus"],
  judges: ["keyboard", "release"],
  interaction: {
    kind: "arrow-key",
    input: "ArrowRight",
    actor: "test",
    target: {
      role: "tab",
      name: "Overview"
    }
  },
  async performInteraction({ page }) {
    await page.keyboard.press("ArrowRight");
  }
});
```

## Active descendant example

The focus snapshot can also track `aria-activedescendant`, which lets the keyboard judge evaluate listbox-style composites even when DOM focus stays on the composite host.

```ts
await page.focus("#city-listbox");

await runAeeOnPage({
  page,
  projectRoot: process.cwd(),
  observers: ["focus"],
  judges: ["keyboard", "release"],
  interaction: {
    kind: "arrow-key",
    input: "ArrowDown",
    actor: "test",
    target: {
      role: "option",
      name: "Tel Aviv"
    }
  },
  async performInteraction({ page }) {
    await page.keyboard.press("ArrowDown");
  }
});
```

## Change-response example

The change-response judge evaluates whether a click, enter, space, or submit interaction produced an observable outcome, by the same rules as the keyboard judge ([What counts as a response](#what-counts-as-a-response)).

```ts
await runAeeOnPage({
  page,
  projectRoot: process.cwd(),
  observers: ["dom", "accessibility-tree", "focus", "network"],
  judges: ["change-response", "release"],
  interaction: {
    kind: "click",
    actor: "test",
    target: {
      role: "button",
      name: "Save"
    }
  },
  async performInteraction({ page }) {
    await page.click("#save");
  }
});
```

## Modal focus-management example

The focus-management judge evaluates an explicit behavioral expectation. For a modal-opening interaction, set `interaction.meta.focusExpectation` to `inside-dialog`; the focus observer records whether the active element moved into an element with `dialog` or `alertdialog` semantics.

```ts
await page.getByRole("button", { name: "Delete Project Alpha" }).focus();

await runAeeOnPage({
  page,
  projectRoot: process.cwd(),
  observers: ["dom", "focus"],
  judges: ["focus-management", "change-response", "release"],
  interaction: {
    kind: "click",
    actor: "test",
    target: { role: "button", name: "Delete Project Alpha" },
    meta: { focusExpectation: "inside-dialog" }
  },
  async performInteraction({ page }) {
    await page.getByRole("button", { name: "Delete Project Alpha" }).click();
  }
});
```

This expectation is intentionally explicit. AEE does not infer that every DOM change containing dialog markup is modal or that every interaction should transfer focus.

## Screenshot and axe example

The visual observer writes separate viewport and full-page PNG artifacts before and after an interaction. The axe observer writes the axe 4.14 JSON result, including passes, violations, incomplete, and inapplicable checks. AEE adds to it in one way that changes a result: when axe leaves a text's `color-contrast` check incomplete because a gradient, a background image or an image is behind the text, AEE hides that text, takes a full-page screenshot and measures the text's color against every pixel behind it. The check passes when every pixel gives the required ratio and fails when none does, and the node moves to the rule's passes or violations with the measurement in `aeeContrast`; a failing node's message gives the measured range in axe's wording. When some pixels pass and some fail, or the text has a shadow or outline, the check stays incomplete with its measurement or reason attached. Pair the `axe` observer with the `axe` judge so violations and incomplete checks reach the release gate.

```ts
await runAeeOnPage({
  page,
  projectRoot: process.cwd(),
  observers: ["visual", "axe"],
  judges: ["axe", "release"],
  interaction: {
    kind: "click",
    actor: "test"
  },
  async performInteraction({ page }) {
    await page.click("#save");
  }
});
```

This produces `visual-viewport-before.png`, `visual-full-page-before.png`, matching after-state images, and `axe-before.json` / `axe-after.json`. An axe violation fails the axe judgment; a run containing only incomplete axe checks remains `unknown` rather than becoming a pass.

## Portable virtual screen-reader example

The portable reader provides deterministic guide-mode navigation without requiring installed assistive technology. Give it a dedicated Playwright page or test so it forms an isolated lane. Its virtual cursor reads the page but does not focus or activate anything. What it says comes from [Guidepup's virtual screen reader](https://github.com/guidepup/virtual-screen-reader), which follows the W3C mappings (ARIA, accname, Core-AAM, HTML-AAM) and is tested against the Web Platform Tests: every state and property it knows, such as invalid, read-only, a description or an error message, a value, a list position or a sort order. AEE loads it into the page as a plain script over the Chrome DevTools Protocol, the way `@axe-core/playwright` loads axe, so a page's Content-Security-Policy does not refuse it. For each step, AEE adds the element's path and position from a DOM snapshot and the role and name Chromium's accessibility tree gives it, so the screen-reader judge can cross-check the two. It therefore needs a Chromium page. Guidepup's reader (0.32) builds its tree from each node's children, so on its own it never enters a frame's document. AEE runs one Guidepup reader in each frame's own document, the way `@axe-core/playwright` runs axe in every frame, and reads each frame in place, as NVDA and JAWS do. The frame's element comes first (Guidepup says its title), then the frame's content, then whatever follows the frame. A step back retraces this exactly, so it goes into a frame from below at its last item. A frame Chrome renders in a process of its own, as it does a cross-site payment or video frame, is read through that process's DevTools session, so frames the page's own scripts cannot see into are read too. Each item records its `frameId` and `framePath`. Each step records the frames it left (`framesLeft`) and entered (`framesEntered`). Guidepup says nothing as it leaves a frame, where NVDA says "Out of frame", so the text transcript adds a line in AEE's own words, such as `AEE: left frame Card payment`, and never changes what Guidepup said.

```ts
import { createPortableVirtualScreenReader, runAeeOnPage } from "@aee/playwright";

const reader = createPortableVirtualScreenReader(page);

await runAeeOnPage({
  page,
  projectRoot: process.cwd(),
  virtualScreenReader: reader,
  observers: ["dom", "accessibility-tree", "focus", "visual", "virtual-screen-reader"],
  judges: ["screen-reader", "release"],
  interaction: {
    kind: "screen-reader-command",
    input: "next-heading",
    actor: "test"
  },
  async performInteraction() {
    await reader.command("next-heading");
  }
});
```

Supported commands are `start`, `next-item`, `previous-item`, `next-heading`, `previous-heading`, `next-landmark`, `next-control`, and `read-current`. Every command records the item, synthesized announcement, timestamp, and DOM focus before and after. The observer writes canonical JSON and a readable text projection for both capture phases.

This is explicitly a semantic simulation. It works without VoiceOver or NVDA, but it does not reproduce their browser/OS accessibility APIs, speech behavior, interaction modes, or bugs. Real VoiceOver and NVDA runs remain an optional AT-fidelity tier.

For a complete isolated lane, declare the command sequence in the user-controlled scenario and pass it to `runVirtualScreenReaderLane(...)`. The lane owns and closes a dedicated browser context, checks the origin before and after every command, and calls `runAeeOnPage(...)` once per command so every action receives fresh DOM, accessibility-tree, focus, visual, Axe, and transcript evidence.

```yaml
journeys:
  - id: explore-homepage
    # ...goal and action permissions...
    virtualScreenReaderCommands:
      - next-landmark
      - next-heading
      - next-control
```

```ts
const lane = await runVirtualScreenReaderLane({
  browser,
  projectRoot: process.cwd(),
  targetUrl: scenario.target.url,
  allowedOrigins: scenario.target.allowedOrigins ?? [scenario.target.url],
  commands: scenario.journeys[0].virtualScreenReaderCommands!
});
```

The lane writes `lane.json`, `transcript.json`, `transcript.txt`, a WebM recording with JSON action timeline and WebVTT captions, and a checksummed `manifest.json`, plus one full AEE run directory for every user-selected command. The schemas package validates each canonical metadata file.

Every navigation outside the allowed origins is stopped, and the reader reads nothing inside a frame whose page is outside them: one a redirect took there (Playwright's `route` handler sees only the first address of a redirect, so the browser follows it), or one the lane stopped, which shows Chrome's error page. The reader still says the frame's element, as a screen reader does before going in, then reads on after it; that transcript step gets `frameNotRead` with the frame's address and why, and `transcript.txt` an "AEE:" note saying it did not read inside and which site to add to the allowed origins to check it. Each command's run leaves the frame out the same way as the start-page lane: Chrome's accessibility tree, axe (whose judgment is `unknown` for a named frame, saying it did not check it) and the screenshots, which cover it with Playwright's `mask`. The lane lists each such frame in `framesNotRead` and each stopped or redirected address in `blockedNavigations`, and a scenario report says both as diagnostics. The lane's video cannot be covered: Playwright's `recordVideo` has no mask, so it still shows what a redirected frame displayed.

## User-authored pointer and keyboard comparison

Declare both input paths and the exact observable outcome in the scenario. Pointer and keyboard paths start from separate, newly loaded browser contexts. The engine executes only these actions, captures a full evidence run after every action, and compares only the requested observable fields.

```yaml
interactionComparisons:
  - id: invoice-details
    name: Invoice details appear on hover and keyboard focus
    pointerActions:
      - id: hover-details
        kind: hover
        target: { role: button, name: Invoice details }
    keyboardActions:
      - id: focus-details
        kind: focus
        target: { role: button, name: Invoice details }
    observe:
      target: { selector: "#invoice-details" }
      visible: true
      text: true
      attributes: [data-state]
    expected:
      visible: true
      text: Invoice total is $24
      attributes: { data-state: shown }
```

```ts
const comparison = scenario.journeys[0].interactionComparisons![0];
const trace = await runInputComparison({
  browser,
  projectRoot: process.cwd(),
  targetUrl: scenario.target.url,
  allowedOrigins: scenario.target.allowedOrigins ?? [scenario.target.url],
  comparisonId: comparison.id,
  ...comparison
});
```

The result is `interaction-trace.json`, validated by `interaction-comparison.schema.json`, plus one WebM/JSON/WebVTT video set per input lane and `manifest.json`. Equivalence and expected-outcome verdicts are separate from each action's Axe/release verdict, so an equivalent interaction cannot conceal an unrelated accessibility failure.

The manifest indexes the trace, JSON and Markdown reports, run and bundle metadata, and every required before/after focus, DOM, accessibility-tree, viewport, full-page, and Axe artifact. It uses relative paths and SHA-256 checksums. Missing required files remain visible and make the manifest partial.

Each lane stops every navigation outside the allowed origins, and reads nothing inside a frame whose page is outside them: one a redirect took there (Playwright's `route` handler sees only the first address of a redirect, so the browser follows it), or one the lane stopped, which shows Chrome's error page. Each action's run leaves the frame out the same way as the start-page lane: Chrome's accessibility tree, the element map, axe (whose judgment is `unknown` for a named frame, saying it did not check it) and the screenshots, which cover it with Playwright's `mask`; the keyboard lane's listening reader leaves it out too. The frame's element is still checked on the page. Each lane lists such frames in `framesNotRead` and each stopped or redirected address in `blockedNavigations`, and a scenario report says both as diagnostics, named by lane. The lanes' videos cannot be covered: Playwright's `recordVideo` has no mask, so they still show what a redirected frame displayed.

Both lanes start from one saved state (`initialState` in the trace): a first context opens the page, with the same guard, and Playwright's `storageState` is taken from it. Only what belongs to the allowed origins is kept: each cookie a browser would send to one of them, by RFC 6265 domain-matching with `tough-cookie`'s `domainMatch`, and each allowed origin's localStorage and IndexedDB. Another site's frame on the page cannot hand either lane its cookies or storage.

## Keyboard and pointer sweep

`runKeyboardPointerSweepLane(...)` checks one page by keyboard and mouse with no authored steps. After each load it waits, as a checkpoint does, for the app to draw the page: until the DOM has been quiet for the capture policy's stabilizing pause, 3 seconds at most. It tabs to every stop from the top of the page, following focus into frames and shadow roots the way the focus observer does, so Tab goes on through the controls inside a frame or a component and on to the rest of the page; the frame's `<iframe>` element, or the component's host, is one stop. Inside a frame the sweep does not read (see below), Tab moves where the sweep cannot see while focus stays on the frame's element, so the walk goes on until focus leaves the frame. Then it reports mouse targets no key reaches (`pointer-only`): not Tab, nor the arrow keys, Home and End of a tablist, menu, listbox, tree, grid, radio group or toolbar that Tab enters, which it presses from there. It also reports content hover shows that keyboard focus never does (`hover-only`). It also reports an item that stands out from a row of like neighbours (list items, links, buttons, tabs, options, menu items) by colour alone (`colour-only`), with no difference in weight, size, underline, border, shape, an icon or text added by a style, no fill or line that appears, and no change in lightness of 3:1, the bar WCAG's technique G183 sets; it is advisory, since only the author knows whether the colour means anything. It also reports an image that may be words drawn as pixels (`text-in-image`): shaped like a line of text, named in 2 to 8 words, not a logo, chart, diagram, map, photograph, screenshot or icon by its name, and drawn mostly in two flat colours in its screenshot. It is advisory, since a flat illustration with a short name looks the same. It also compares how text looks with what the accessibility tree says, and reports a short line styled as a title (bold and larger than the body text, or 40% larger) that has no heading role (`looks-like-heading`). That one is advisory: typography cannot prove the author meant a heading, so it never blocks release. With `activateControls: true` it also presses each on-page control by keyboard and by mouse from a fresh page, and reports a different result (`activation-differs`), focus left on nothing visible (`focus-lost`), or new text a screen reader does not say (`status-not-announced`): text in no live region that was on the page before the press (an alert counts either way), that focus did not move to, and that no page load or change in the control's own expanded, pressed or checked state explains. That one is advisory too, since whether the text is a status message is the author's call. New content that holds a field to fill in (an input, a select, a text area or an editable area) is a form the press opened, not a message, and is reported as `form-not-announced` when the control did not say it expanded and focus did not move into it; the fix is a disclosure with `aria-expanded` or focus moved to the form's first field, not a live region. It also reports a press whose request fails (`failure-not-announced`): a request a script sends that gets an error status or no response, while the page shows and says nothing new. A request the page cancels, as a page load does, does not count, and the request is named by its method and outcome, never its address. It is advisory too: a failed background request can be harmless. Each press is read once the page has settled, so a message that comes a moment later counts. Links and form submit buttons are never pressed, and a press that navigates outside the allowed origins is stopped before it leaves the page. A press that goes to an address on the site that redirects outside them cannot be stopped, since the browser follows a redirect before the route handler is asked, so the sweep checks where the page is before and after each read and reads nothing there; the redirect's address is listed in `blockedNavigations`. Either way the press is compared by where it set out for, so a control a click takes off-site and Enter does not is still `activation-differs`. A press that sets out for a page on the site that does not load, so that Chrome shows its own error page, is compared the same way: the sweep reads nothing on Chrome's error page, lists the page in `failedNavigations` with the control and Chrome's reason, and sweeps on. A frame that a redirect takes outside the allowed origins is not read either, nor any frame inside it, nor one showing Chrome's error page: each is listed in `framesNotRead` with why, the frame element on the page is still swept, the redirect's address is in `blockedNavigations`. The browser has still loaded and drawn that frame, so the lane covers it in its pictures with Playwright's screenshot [`mask`](https://playwright.dev/docs/api/class-page#page-screenshot-option-mask), a solid box in Playwright's pink `#FF00FF`: in the full-page screenshot and in every Tab stop's focus crop, which the focus-visible check compares too. A Tab stop that is such a frame keeps its focus crop, showing where the frame is, but its focus is not checked, since both of its pictures are covered: it has no `focusVisible`, and its `notChecked` gives the frame's reason, naming the site. The report's Focus layer says "Not checked" with that reason, and flags nothing. The lane's video cannot be covered: Playwright's `recordVideo` has no mask, so the video still shows what such a frame displayed. A start page that redirects outside them stops the sweep before it reads or presses anything, and its record is `blocked`: the browser's route handler sees only the first address of a redirect, so the sweep checks where the page landed each time it loads it. A sweep whose browser cannot open its pages still writes its record and manifest, marked `failed`. If Tab reaches nothing on a page with links, buttons or other controls the keyboard reaches without a script, the sweep decides nothing: the page was not ready or a script stops Tab, so it reports no finding, its record is `failed` with that reason, and the keyboard row reads "Needs review".

```ts
const sweep = await runKeyboardPointerSweepLane({
  browser,
  projectRoot: process.cwd(),
  targetUrl: scenario.target.url,
  allowedOrigins: scenario.target.allowedOrigins ?? [scenario.target.url],
  activateControls: false
});
```

The lane writes `keyboard-pointer-sweep.json`, validated by `keyboard-pointer-sweep-lane.schema.json`, a full-page screenshot with where each finding is on it, and `manifest.json`.

## Approved scenario CLI

The CLI composes those lane runners for an approved YAML scenario:

```bash
aee plan scenario.yml
aee run scenario.yml --output aee-output/scenarios
aee run scenario.yml --open
aee run scenario.yml --ci
```

The compiled digest must match `approval.approvedPlanDigest`. Every journey's start page is
checkpointed once before anything acts on it (screenshots, DOM, accessibility tree, focus and the
pinned axe rules, as the `page-load` lane `<journey>-start-page`) and gets the keyboard and pointer
sweep. A frame on the start page whose page is outside `allowedOrigins`, which a redirect can take
it to, is not read: its `<iframe>` element is still checked on the start page, axe leaves the frame
out with its element, the screenshots cover it with Playwright's `mask`, its name comes from
Chrome's accessibility tree, and the report says axe did not check it and names its address, so the
page is "not decided" until that origin is added or the frame is checked another way. A frame
with no accessible name fails `frame-title`; beyond those, execution is limited to concrete `virtualScreenReaderCommands`
and `interactionComparisons`. `allowedActions` define the safety boundary, and only one of them acts
on its own: `activate-page-controls` lets the sweep press on-page controls. The result includes `aee-report.html`, `aee-report.json`, `aee-report.md`, the compiled
plan, and one scenario-level `manifest.json` that validates and re-hashes the child-lane evidence.
Verdict and evidence completeness are reported separately, and incomplete evidence cannot pass;
nor can a run with no axe result, which reads "not decided".

`aee-pr-comment.md` is the same report as one pull-request comment. It opens with the verdict and
the four status rows, then lists the blocking fixes, then the advisory results, then any AI
suggestions, each labelled as AI. Every finding is a collapsed `<details>` block with the problem,
up to five affected elements, the fix and its a11y-skills pattern. Element names, selectors and AI
wording are shown as code, and other text that can come from the page is escaped, so a tested page
cannot add markup, mention people or link issues in the comment. The full report keeps everything
the comment leaves out.

`aee comment <folder>...` gathers every assessment under the folders (a scenario's, or each test's
from the fixture) into the one comment AEE keeps on a pull request. One assessment reads like its own
PR comment. Several make one summary: each status row with how many tests had each result, every
distinct problem once with the tests that saw it, and the tests by outcome. An element failing a rule
is one problem however many tests render it, so the comment grows with the problems, not the tests;
past GitHub's size limit the rest are counted. With `--post` it finds its earlier comment by the
hidden marker it starts with and updates it, or creates it on the first run; `--fail-on blocking`
(default), `incomplete` or `never` sets the exit code. The GitHub Action (`action.yml`) runs this
after the scenario or test command.

## Drop-in test fixture

Once AEE is [installed from GitHub](../README.md#install-from-github), an existing Playwright spec
gets it by changing one import:

```diff
- import { expect, test } from "@playwright/test";
+ import { expect, test } from "@aee/cli/test";
```

`@aee/cli/test` also re-exports Playwright's types, such as `Page`, so a spec that imports them on
the same line needs no other change. Every page load the test starts (`goto`, `reload`,
`setContent`, `goBack`, `goForward`) is checkpointed as soon as it returns, and so is the page as a
passing test leaves it, unless the test never loaded one: a test that only calls `page.request`
leaves the blank page every tab starts on, and that is not checked. A checkpoint
runs the same focus, DOM, accessibility-tree, visual and axe capture as an `aee run` step, on the
test's own page and session, and waits for the load that started it, so the test never races it.
For a state no page load reaches, such as an open dialog, the test names one:

```ts
test("the help dialog opens", async ({ page, checkpoint }) => {
  await page.goto("/help");
  await page.getByRole("button", { name: "Open help" }).click();
  await checkpoint("dialog open");
});
```

Each test gets one assessment in its output folder (`test-results/<test>/aee/`) with the same
`aee-report.html`, `aee-report.json`, `aee-report.md`, `aee-pr-comment.md` and `manifest.json`
as `aee run`, and the HTML report and PR comment are attached to the test's results. The report is
called what the test is called, and the test prints one line with the verdict and the report's path,
such as `AEE: release blocked, 2 fixes needed. Report: test-results/…/aee/aee-report.html`. Its plan
profile is `playwright-test`.

Where a passing test ends on a web page that no other test of the run has ended on, the fixture also
checks that page by keyboard and with the virtual screen reader. The keyboard and mouse sweep Tabs to
every stop, finds mouse targets Tab never reaches and content only hover shows; it does not press
controls. The reader starts at the top of the page and reads on, item by item, up to twelve items or
the end of the page. Both run on the test's own page, from a fresh load of its address, so they keep
the test's session, cookies, storage and routes, such as a mocked sign-in or mocked data, and they
record no video. A page is its address without query or fragment, and each is checked once per run,
so a suite pays once per page; another test ending on a checked page reads "Checked in another
test" in its keyboard and reader rows. A page that is not on the web (about:blank, a data: or a
file: URL) is checked with axe only. A test that did not pass, did not end on a web page, or has the
checks off reads "Not in this run", and the row's detail says which. The report records why
(`completeness.plannedChecks.skipped`), and the PR comment counts each result apart. The checks get
three minutes of their own on top of the test's timeout. To turn them off for a project, a file or a
test:

```ts
test.use({ aee: { keyboardAndReader: false } });
```

Since the sweep presses nothing, the fixture watches the presses the test makes instead, in every
test and whatever the setting above: each click, double-click, tap, key press, check or uncheck,
from just before it until the test's next action, page load or checkpoint, or its end. So a press is
read with whatever the test waited for after it, and the watch adds no time. Text a press shows that
a screen reader does not say is reported as `status-not-announced` (or `form-not-announced` when it
is a form the press opened), and a request a press sends that
fails while the page shows and says nothing as `failure-not-announced`, both advisory, as when the
sweep presses controls in `aee run`. They are recorded as a lane of their own (`test-observed-presses`,
marked `pressedBy: "test"`); a press inside an iframe is not read. A press with a finding is
captured as the test left it, a full-page screenshot taken before the test's next step, so the
report draws the element on the page it was found on.

The fixture reports; it never fails a test. `@playwright/test` is a peer dependency, from 1.65.1 on, so
the fixture extends the runner the project already has and `aee run` launches the same Playwright:
installing AEE leaves a project's Playwright as it was.

## Network example

The network observer can capture request and response activity around an interaction.

```ts
await runAeeOnPage({
  page,
  projectRoot: process.cwd(),
  observers: ["network"],
  judges: ["release"],
  interaction: {
    kind: "click",
    actor: "test"
  },
  async performInteraction({ page }) {
    await Promise.all([page.waitForResponse("https://aee.test/api/save"), page.click("#save")]);
  }
});
```

## Capture policy example

`runAeeOnPage(...)` also honors `policy.capture`, which lets a flow disable specific capture types or wait longer before the after-phase observers run.

```ts
await runAeeOnPage({
  page,
  projectRoot: process.cwd(),
  observers: ["dom", "accessibility-tree", "visual"],
  judges: ["change-response", "release"],
  policy: {
    name: "stable-dom-only",
    capture: {
      includeAccessibilityTree: false,
      includeScreenshots: false,
      stabilizeAfterInteractionMs: 500
    }
  },
  interaction: {
    kind: "click",
    actor: "test",
    target: {
      role: "button",
      name: "Save"
    }
  },
  async performInteraction({ page }) {
    await page.click("#save");
  }
});
```

## Pointer and keyboard outcome comparison

`comparePointerAndKeyboardOutcomes(...)` runs both paths from the same reset state. The caller defines what observable outcome matters, such as tooltip visibility and text.

```ts
const result = await comparePointerAndKeyboardOutcomes({
  reset: () => resetChart(),
  performPointerInteraction: () => point.hover(),
  performKeyboardInteraction: () => point.focus(),
  captureOutcome: () => readTooltipState()
});
```

## Motion-control verification

`verifyMotionControl(...)` samples motion, requests the stop action, then takes two later samples. A pass requires zero active animations and the same caller-defined visual signature in both later samples.

```ts
const result = await verifyMotionControl({
  sample: () => readTickerMotion(),
  requestStop: () => pauseButton.click(),
  settleMs: 100
});
```

These helpers are explicit probes rather than universal WCAG judgments. The test author chooses the relevant controls, outcomes, animation scope, timing, and expected equivalence.

## Notes

- `outputDir` is optional. When provided, AEE writes reports and captured artifacts into `outputDir/<run-id>/`.
- A caller-provided `runId` must contain 1–128 letters, numbers, dots, underscores, or hyphens and must begin with a letter or number. Path separators and traversal segments are rejected before output is created.
- Without `outputDir`, `runAeeOnPage(...)` still returns in-memory `reportArtifacts`.
- `policy.capture` filters incompatible observer requests before execution and records the applied capture policy in the emitted run config.
- The DOM observer relies on `page.content()`.
- The accessibility-tree observer uses a direct snapshot hook when available and falls back to Chromium CDP for real Playwright pages: `Accessibility.getFullAXTree` for every frame `Page.getFrameTree` lists, and for each frame Chrome renders in a process of its own (a cross-site frame under site isolation) through a session Playwright opens on that frame (`browserContext.newCDPSession(frame)`). Every node keeps its `frameId`, and the snapshot lists each frame with the `<iframe>` element that holds it (`DOM.getFrameOwner`). The element map and the heading look-alike check read every frame the same way, with each frame's DOM snapshot joined to its `<iframe>` element; an element inside a frame carries a `framePath` (the `<iframe>` elements it is inside, outermost first, as axe-core lists them) and a box in the full-page screenshot's coordinates.
- The focus observer snapshots `document.activeElement`, the deepest active element through shadow roots (closed ones too) and every frame, cross-site frames included, the complete focus chain, focus-visible computed styles, `aria-activedescendant`, and the browser accessibility tree's focused node in whichever frame holds it. Each focused element records its place in the page's tab order (`focusOrderIndex`, out of `focusableCount`), counted across the top document and every frame: each document's tab stops come from [tabbable](https://github.com/focus-trap/tabbable), which orders them by HTML's sequential focus navigation and enters shadow roots, closed ones included (read over the DevTools protocol and given to tabbable as its `getShadowRoot` function), and each frame's tab stops sit at its `<iframe>` element's place, as Chrome's Tab moves through them. A frame with `tabindex="-1"`, hidden or under an `inert` host is skipped, and a frame with nothing to focus is one stop itself. When a frame cannot be read or placed (an `<object>` frame), no place is recorded, since every later place would shift. Whenever the order was counted, every element in the record carries `focusableCount`, so one with a count and no place is known not to be a tab stop. The record also says whether the page itself has focus (`documentHasFocus`, the top document's `document.hasFocus()`): when no element of a document has focus, the browser names its `<body>` as the active element, both when focus is lost inside the page and when Tab has moved focus past the last tab stop to the browser's own controls.
- Focus snapshots include the containing dialog context when the active element is inside a native or ARIA dialog.
- The focus-management judge supports explicit `inside-dialog`, `preserve`, and `target` expectations. Pointer hover is required to preserve focus; an authored focus action must resolve to its requested target. A target given by `selector`, or by `role` and `name`, is found in the page by Playwright as the action found it (`page.locator`, or `page.getByRole(role, { name, exact: true })`, where `exact: false` in the target matches part of the name), and the focus record's `requestedTarget` says whether that element is the one with focus; neither the selector nor the role and name is compared as text with the focused element's. A target that matches no element or several makes the verdict `unknown`, with the reason. `preserve` passes when focus is on the same element before and after, as the browser numbers it (the frame and the element's `backendDOMNodeId`), not when the two have the same path, role and name; records without those numbers make it `unknown`.
- The keyboard judge relies on deep focus evidence for tab order, role- and orientation-aware composite navigation, `aria-activedescendant`, and role-aware Enter/Space activation. It evaluates only user-authored actions; unsupported or context-dependent combinations return `unknown`. Focus on a document's `<body>` with no place in the tab order, while the page has focus, is lost focus and fails Tab, Enter, Space and arrow keys alike. A `<body>` with a place is a frame with nothing to focus, which Chrome's Tab stops on, and passes. A `<body>` while the page has no focus is Tab leaving the page: it passes from the last tab stop (Shift+Tab from the first) and is `unknown` from any other. A Tab that moves against the predicted tab order is `unknown`, not a failure, with both places named: the browser's Tab is what a user gets, and the prediction can be wrong (Chrome puts a popover's content right after the control that opened it; tabbable keeps document order). The change-response judge does not count focus lost to `<body>` as a response.
- The change-response judge currently evaluates click, enter, space, and submit interactions. It needs the accessibility-tree observer to fail one; the DOM observer's markup diff is supporting evidence only.
- After an interaction, the accessibility-tree record lists what changed in Chrome's tree (`meta.accessibilityChanges`: the focused node before and after, each tracked state, name, shown or hidden node, and which control names it with `aria-controls`). The reader record lists the live-region announcements Guidepup made during it (`meta.newLiveRegionAnnouncements`). Both are checked by `evidence-record.schema.json`.
- The visual observer uses a screenshot snapshot hook and captures separate viewport and full-page PNG artifacts before and after the interaction.
- The axe observer pins `@axe-core/playwright` 4.14.1, runs the cumulative WCAG 2.0/2.1/2.2 A/AA tag selection, and retains every raw result category.
- The portable virtual reader speaks through Guidepup's virtual screen reader in the page, validates its canonical transcript against JSON Schema, and records DOM focus before and after every command.
- The screen-reader judge requires transcript presence and focus separation, then finds the element the reader read in the same-checkpoint accessibility tree by its DOM node (`backendDOMNodeId` with its `frameId`, since node ids repeat across frames in other processes) and compares it whole: role, name, description, value, every state and property Chrome reports, and whether the tree leaves it out (with Chrome's reason). A different element with the same role and name does not count. It also requires a full DOM snapshot, non-zero rendered bounds, and a full-page screenshot. Missing inputs return `unknown`; an untruncated DOM/AOM contradiction fails. This verifies deterministic semantic agreement and visual presence, not pixel meaning.
- The network observer tracks request and response events between `setup` and `teardown`, snapshots the accumulated log before and after the interaction boundary, and summarizes new request/response activity in record metadata.
- Before network artifacts are persisted, AEE removes URL credentials and fragments, redacts all query and header values, replaces request bodies, and drops unknown event fields. URL paths remain visible. See [Evidence privacy](privacy.md).
- The markdown reporter now opens with triage sections for blocking judgments, unresolved signals, and suggested fixes.
- `@aee/cli` installs Playwright for its real-page scenario runner. Direct `@aee/playwright` consumers still provide a compatible Playwright page or browser.
