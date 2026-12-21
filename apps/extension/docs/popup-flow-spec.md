# Popup flow redesign (spec)

Status: draft for review. Colours, fonts and dark mode stay as in `popup.html` (`--pt-*` tokens). Only the layout and the flow change.

## Why

- After "Fill this form" the progress and result blocks take the popup's full height. The customer list is the only element allowed to shrink, so it is squeezed to zero by accident.
- Hub appears 3 times. Files and Profile appear twice (footer and pane tabs).
- The result shows Filled / Skipped / Failed only. It cannot show questions, uploads, CAPTCHA or locked boxes.
- AI approvals sit in the main popup.

## Principle

The popup is a state machine. One body state decides what is visible. A state hides what it does not need on purpose; nothing is hidden by lack of space. Each state has one scroll region and one primary action.

## States

| State | Body class | Visible | Primary action | Footer |
|-------|-----------|---------|----------------|--------|
| Locked / offline | `is-locked` | Message, one button | Open Hub to sign in | none |
| Pick | `st-pick` | Header, form name, search, list | none (tap a customer) | none |
| Ready | `st-ready` | Header, customer bar, summary, "Missing for this form" | Fill this form | Files, Profile (links) |
| Running | `st-running` | Header, customer bar, phase steps | Cancel | Cancel |
| Result | `st-result` | Header, customer bar, headline, "Needs you" list | Fill again | Undo, New customer |
| Settings | `st-settings` | Theme, AI approvals | Back | none |

Rules:
- The customer list exists only in `st-pick`. Fill moves to `st-running`; the list is not shown again until "New customer".
- Hub is in the header only. Settings is a gear in the header.
- The customer bar (name, phone, change link) is shown in every state after Pick.
- The state survives closing the popup (kept in `chrome.storage.session`, per tab).

## Layout (Chrome side panel)

The UI is a Chrome side panel (`manifest.json` `side_panel.default_path` is `popup.html`), not a toolbar popup. Height is the browser window height and width is set by the user (about 320 to 700 px). The Stitch mockups use 360 x 560 as a typical size. Design for 320 px wide and any height from 400 px up; use `100dvh`, not a fixed height.

Header (fixed) / customer bar (fixed) / body (the only scroll region, `flex: 1; min-height: 0; overflow-y: auto`) / footer (fixed, one row).

## Running

Phases with a tick per finished phase: Reading the form, Planning, Filling, Checking. Elapsed seconds. Cancel button. If the server gives no answer: "No answer from the server. The form may still be filling. Check the page, then fill again." (error `pipeline_no_answer`).

## Result

- Headline: "142 of 171 filled".
- "Needs you", grouped, each row with a "Show" button that scrolls to the box on the page:
  - Questions (boxes the planner asked about)
  - Uploads (file boxes)
  - CAPTCHA / OTP
  - Locked (opens after another box is filled)
  - Did not match (value mismatch)
- Empty case: "Everything on this page is filled. Check it and submit."
- Actions: Fill again, Undo, New customer.

Data: the grouping needs the pipeline result's per-box reasons from the server. Until the popup receives them, the groups fall back to the current Filled / Skipped / Failed lists.

## Loading, empty and error states (every screen needs all three)

| Screen | Loading | Empty | Error |
|--------|---------|-------|-------|
| Pick | Skeleton rows (3), not "Loading customers…" text | "No customer matches "Kav"" with "Add customer in Hub"; separate note "No form detected on this tab" with what to do | "Could not load customers" with Retry |
| Ready | Skeleton for the form summary while the page is read | "No form detected" (Fill disabled, reason shown next to the button, not only in a tooltip) | "Could not read this page" with Retry |
| Running | Phase list is the loading state | n/a | Failed phase shown with its reason; Cancel becomes "Back" |
| Result | n/a | "Everything on this page is filled. Check it and submit." | `pipeline_no_answer`: "No answer from the server. The form may still be filling. Check the page, then fill again." The internal code is not shown to operators; a collapsed "Details for support" line holds it. |
| Locked / offline | n/a | n/a | "Sign in to start filling forms", Open Hub, Retry connection |

Mockups: Pick, Ready, Filling, Result, Signed out, Pick (empty and loading), Fill error (Stitch project `6546584670194128046`).

## Accessibility (WCAG 2.1 AA)

- Every control is a real `<button>`, `<a>` or `<input>`. No clickable `div`. The customer rows are a list of buttons, not a `listbox` of divs.
- Tab order follows the visual order. A state change moves focus to that state's heading (`tabindex="-1"`), so a keyboard or screen-reader user is not left on a hidden control.
- Esc goes back one step (Settings to previous state, Ready to Pick). Enter on a customer row selects it.
- Icon-only buttons (gear, clear search, back) have `aria-label`.
- Progress: `role="progressbar"` with `aria-valuenow`; the phase list is `aria-live="polite"`. The result headline is `role="status"`.
- Colour is never the only signal: each status has an icon and text (Filled, Needs you, Locked, Error).
- Text contrast 4.5:1 or better in light and dark; checked for the amber and muted text, which are the weakest in the current palette.
- Respect `prefers-reduced-motion` (no spinner animation, no skeleton shimmer).
- Touch and click targets at least 32 px tall.

## Component structure (code)

`popup.ts` is about 2000 lines and `popup.html` about 1260, which is past the skill's size limit. The rebuild splits it by state, each part under about 200 lines, with data kept apart from drawing:

- `popup/state.ts`: the one state machine (`pick`, `ready`, `running`, `result`, `settings`, `locked`) and its storage.
- `popup/data/*.ts`: customers, page form, fill run. They return data and never touch the DOM.
- `popup/views/*.ts`: one file per screen. Each takes data and returns DOM; none call the network.
- `popup/styles/*.css`: tokens (the existing `--pt-*`), layout, one file per view.

## Responsive and verification

Check at 320, 360 and 400 px wide, and at 400, 500 and 600 px tall, in light and dark. Before a PR is ready:

- [ ] No console errors in the popup page.
- [ ] Tab through every state; focus is always visible and never lost.
- [ ] Screen-reader check of Pick, Running and Result.
- [ ] Loading, empty and error shown for each screen above.
- [ ] Result with 200 "Needs you" rows scrolls inside the body; header and footer stay fixed.
- [ ] No axe-core warnings.

## Build order (small PRs)

1. Split `popup.html` CSS and `popup.ts` into `state`, `data`, `views` and `styles` as above; no visual change.
2. Body state classes and navigation (Pick, Ready, Settings); remove duplicate controls.
3. Running and Result with the fixed layout and the "Needs you" list.
4. Polish: keyboard, focus, 320 px, dark mode.
