# Implementation Roadmap

This roadmap turns the evidence architecture into incremental, testable releases. It holds the
engine's design targets; the steps that build them, and which are done, are in
[the master plan](MASTER-PLAN.md).

## Milestone 1 — Evidence foundation (implemented for authored Core scenarios)

- Version journeys, meaningful actions, checkpoints, and isolated active lanes.
- Capture synchronized viewport image, full-page image, DOM, accessibility tree, Axe, and deep
  focus state before and after every authored action.
- Preserve action release verdict and scenario evidence completeness independently.
- Aggregate checksummed lane manifests into one scenario-level manifest by re-hashing every artifact.
- Produce integrated HTML, JSON, and Markdown reports with explicit privacy and AI labels.
- Execute approved YAML scenarios from the CLI with `--open`, `--ci`, and `--output` behavior.

Exit test: a keyboard journey with two actions can be replayed; every report conclusion resolves to
same-checkpoint evidence and missing evidence cannot pass.

## Milestone 2 — Portable automated lanes (in progress)

- Maintain pinned axe 4.14 capture with the cumulative WCAG 2.0/2.1/2.2 A/AA selection and full raw results.
- Expand cross-evidence validation beyond the implemented deterministic portable-reader check. The current judge requires focus separation, a same-checkpoint DOM target, matching accessibility-tree role/name/heading level, non-zero rendered bounds, and a full-page screenshot. Pixel-level meaning and contextual interpretation remain review work.
- Expand the implemented user-authored pointer/hover and role-aware keyboard matrix beyond its current bounded activation and composite-navigation cases. Unsupported or context-dependent combinations remain explicitly untested.
- Expand the implemented per-lane WebM persistence, JSON sidecars, and WebVTT captions with scenario-level retention policy.
- Enforce dependency-aware `untested` plus `blockedBy` behavior.

Exit test: one journey correlates keyboard, pointer/hover, virtual-reader, visual, DOM/AOM, focus,
axe, transcript, and video evidence without active-driver interference.

## Milestone 3 — Context specialists and verified fixes (exit test passes for allowlisted names)

- Implement provider-neutral specialists only for registry-allowlisted cases.
- Require full-page visual, full DOM, full accessibility tree, tool results, and stable input hashes.
- Label AI output in HTML, JSON, Markdown, and CLI; record prompt/model/provider provenance.
- Add the cross-evidence verifier and contradiction handling.
- Apply approved proposals only in an isolated worktree/branch and rerun the same journey.
- Implement `--fix` (`aee fix`); never merge or deploy automatically.

Exit test: a missing button name is found by axe, worded contextually by a specialist, applied in
isolation, and deterministically verified with visual/DOM/AOM/screen-reader agreement.

## Milestone 4 — Optional AT fidelity (built except its exit test)

VoiceOver and NVDA run through Guidepup (master plan 10.8), each result records how it ran (12.3),
and `npm run readers:compare` sets them beside the portable lane. The exit test is master plan 12.1.

- Run VoiceOver and NVDA in separate OS-specific workers through Guidepup and its Playwright integration, `@guidepup/playwright`, where supported (see the master plan's decisions log).
- Preserve command and transcript evidence with OS, browser, AT, locale, and voice metadata.
- Compare real-AT results with the portable lane without treating them as interchangeable.

Exit test: unsupported AT environments remain explicit and never block the default Core profile
unless policy requires the AT-fidelity tier.

## Milestone 5 — Auditable learning loop (planned)

Builds on master plan 11.6, which scores each specialist in the same runner as the judges.

- Add immutable AI evaluation, correction, fix-verification, and evaluator-release schemas.
- Support reviewer dispositions, reason codes, sanitization, consent, case fingerprints, and
  original-versus-corrected provenance.
- Build per-specialist evaluation suites with protected holdouts.
- Gate prompt/model/example promotion on accuracy, citation validity, `cantTell` calibration,
  verified-fix rate, privacy, and regression slices.
- Canary versioned releases and support immediate rollback.

Exit test: a rejected AI proposal can become a sanitized eval fixture only after explicit consent;
a worse candidate cannot be promoted, and a prior evaluator release can be restored.
