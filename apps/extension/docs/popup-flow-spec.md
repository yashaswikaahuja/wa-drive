# Side panel flow

Status: built in 5.93.29 (register row S42); Result screen fixes in 5.93.30 (S43); Pick, Ready and group-header polish in 5.93.31 (S44); copy icons on Profile in 5.93.32 (S45). Colours, fonts and dark mode use the `--pt-*` tokens shared with the Hub paper theme. Stitch mockups: project `6546584670194128046`.

## Why it was rebuilt

- After "Fill this form" the progress and result blocks took the panel's full height. The customer list was the only part allowed to shrink, so it was squeezed to zero by accident.
- Hub appeared 3 times; Files and Profile twice.
- The result showed Filled / Skipped / Failed only. It could not show questions, uploads, CAPTCHA or locked boxes.
- AI approvals sat in the main panel.
- `popup.ts` was 2,080 lines with markup and logic mixed.

## Principle

One state (`popup/state.ts`) and one screen at a time (`body[data-view]`). A screen hides what it does not need on purpose; nothing is hidden by lack of space. Each screen has one scroll region (`#view`) and one primary action.

## Screens

| View | Shows | Primary action | Action bar |
|------|-------|----------------|------------|
| `loading` | Skeleton rows | none | none |
| `locked` | "Sign in to start filling forms" or "Your session expired" | Open Hub to sign in | none (Retry connection link) |
| `pick` | Form page note, search, AI-request note (neutral, under the search), customer list; a "63% ready" pill only on profiles under 85% | tap a customer | none |
| `ready` | Customer bar with Change, form page card, "Missing for common forms" | Fill this form | Profile, Files (small outlined buttons) |
| `running` | Spinner, current step, progress bar, elapsed time | none | none |
| `result` | Headline "41 of 59 filled", segment bar, "Not tried yet", "Needs you" groups, "What was filled" | New customer, or Fill again when it would do something new (see below) | Fill again or New customer, Undo |
| `error` | What happened and what to do; the code under "Details for support" | Fill again | New customer |
| `profile`, `files`, `settings` | Side screens; Back returns to the screen they were opened from. Profile: each saved value has a small copy icon (clipboard; the status line names the field, never the value) | Back | Back, Open in Hub |

Rules:
- The customer list exists only on `pick`. After Fill it does not return until Change or New customer.
- Hub and Settings (gear) are in the header only. The gear shows a dot when an AI data request waits or the extension and server builds differ.
- The selected customer is kept in `chrome.storage.session` (`_cc_selected`) and restored when the panel opens.
- Moving to another tab or site clears a result and its page outlines and goes back to Ready.

## Layout

The UI is a Chrome side panel (`manifest.json` `side_panel`): height is the window height, width is set by the user. Header, customer bar, `#view` (the only scroll region), status line, action bar. `height: 100dvh`. Checked at 320 x 400 and 360 x 560, light and dark.

## Running: what it does not show, and why

- **No Cancel.** Neither the extension nor the server can stop a fill once it started (`runProductFill` takes no abort signal; the server route has no cancel). A Cancel button would not stop the fill, so there is none. Adding one needs a server cancel route and an abort path in `@cc/orchestrator`.
- **No phase list.** The server pipeline reports progress only at the start and at the end, so the screen shows one step and the elapsed time instead of invented phases.

## Result groups

Built by `popup/result-model.ts` from the fill records (server pipeline rows and legacy kernel records):

| Group | Records |
|-------|---------|
| Not tried yet | reason says the server ran out of time or got no AI answer (`planning ran out of time; press Fill again`). Shown above "Needs you" as one card; the boxes are under "Which boxes" |
| Questions | `failReason: needs_operator` (asked); reason in plain words, e.g. "not in the customer profile" |
| Uploads | `file upload: …` or `human_gate:upload`; with "Open files" |
| CAPTCHA and OTP | `result: waiting_human`, `CAPTCHA: …`, `OTP: …` |
| Did not take | `result: failed` / `error`, e.g. "the page changed the value" |
| Check these | filled with `needsReview` (also outlined on the page) |
| Locked until another box is filled | `locked now; …` (collapsed) |
| Skipped | everything else not filled (collapsed) |

Submit buttons and controls that are not part of the application are left out of the total. Each row has a Show button that scrolls the page to the box and flashes it; it reads and changes nothing.

Box names: the page label if it has letters; otherwise the profile key in words ("gender" → "Gender"), then "Box in <section>", then "Unnamed box". Some portals label boxes only with a number ("17290"); a number or a selector is never shown as the name.

Main button: Fill again is the main button only when it would fill something new, that is, boxes were not tried yet or a CAPTCHA/OTP must be typed before the rest can fill (`fillAgainFirst`). Otherwise the operator finishes the page by hand, so New customer is the main button and Fill again is secondary.

The scroll region fades out in its top padding, so a card scrolled up does not look cut off under the customer bar.

Headline legend: filled, need you, not tried yet, open later (locked), skipped, each shown only when above zero. Collapsed groups put the count on the right like open groups, with a chevron after it.

## Accessibility

- Real buttons, inputs and lists. Customer rows are buttons in a `<ul>`.
- Each screen change moves focus to the screen heading (`tabindex="-1"`); on Pick, to the search box.
- Search: ArrowDown into the list, ArrowUp/Down between rows, Enter selects, Esc clears. Esc on Ready goes back to Pick; on a side screen, Back.
- Icon-only buttons have `aria-label`. Progress is a `progressbar` with `aria-valuenow`; the step text and the status line are `aria-live="polite"`; error cards are `role="alert"`.
- Every status has an icon and text, never colour only.
- Contrast: the primary button fill (`--pt-primary`, 22 90% 41%) gives white text 4.6:1; warning text uses `--pt-warning-ink` (30 90% 30%, about 6.4:1 on white) instead of the amber fill colour.
- `prefers-reduced-motion` stops the spinner and skeleton animation. Targets are at least 32 px tall.

## Code

`popup/` is ES modules bundled into `popup.js` by `scripts/build-extension-entries.ts` (esbuild, iife). `popup.js` is generated and git-ignored; `pnpm build` / `pack` writes it. Typecheck: `tsc -p popup/tsconfig.json` (part of `pnpm typecheck`).

- `state.ts`: the state and Back target. `shell.ts`: frame, focus, status line.
- Data (no DOM): `session.ts`, `hub.ts`, `profiles.ts`, `page.ts` (tab, outlines, Undo, Show), `fill.ts`, `files-data.ts`, `privacy.ts`, `result-model.ts`.
- Views (no network): `views/*.ts`, one file per screen. Text goes in with `textContent` (`dom.ts` `h()`), never as HTML.
