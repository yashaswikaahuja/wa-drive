# CyberControl extension (eyes + hands)

Chrome MV3 package. **Does not own business planning** — that lives in `extension-service`.

Workspace package: `cybercontrol-extension` (lives at `apps/extension`). It depends on `@cc/*` workspace packages by **name** (same pattern as extension-service → `@cybercontrol/svc-*`), not relative `packages/` paths.

Rebuild bundles: `pnpm --filter cybercontrol-extension build` (or root `pnpm build:bundles`). Scripts under `scripts/` resolve `@cc/*` via `node_modules` and write path-stable `*-bundle.js` inject files here.

The committed bundles must match their sources: a change to `packages/cc-*` ships only once its bundle is rebuilt and committed in the same pull request. CI check CHECK-013 (`node --experimental-strip-types tooling/check-extension-bundles.ts`) rebuilds all nine bundles and fails when one differs.

## Layout

| Path | Role |
|------|------|
| `perception/`, `runtime/` | Product ActionPlan path (perceive → execute) |
| `autofill/`, `drivers/` | **Sequential kernel** (cafe default Fill) — **keep paths stable** |
| `autofill/executor/*.js` | Task-split of the old monolith (`debug`, `fill-one`, `sequential`, …); facade `autofill/executor.ts` |
| `application/fill-orchestrator.js` | Popup-side orchestration + inject lists |
| `shared/` | Utilities used by both stacks |
| `sw/` | Service-worker helpers (`importScripts` from `background.ts`) |
| `popup.html` / `popup.css` / `popup/` | Operator UI (Chrome side panel). `popup/` is ES modules (state, data, one file per screen) bundled into the generated, git-ignored `popup.js` by `scripts/build-extension-entries.ts`. Flow and rules: `docs/popup-flow-spec.md` (Result groups, box names and which button is the main one are in its "Result groups" section). |
| `background.ts` | Service worker **entry** (manifest) |
| `runtime/ws-client.js`, `runtime/wss-session.js` | Authenticated WSS after HTTPS JWT |

## Inject lists (do not casual-rename)

Canonical lists: `application/fill-orchestrator.js`

- `SEQUENTIAL_KERNEL_SCRIPTS` — default cafe fill  
- `PRODUCT_PATH_SCRIPTS` — ActionPlan / perception stack  

Also duplicated in places inside `background.ts` / `popup.ts` for legacy/agent inject — update all if paths change.

## Auth

1. JWT arrives via trusted `CONNECT` or storage (minted over **HTTPS**).  
2. Service worker opens **WSS** with `?token=`.  
3. Fill plan / live debug prefer WSS; HTTPS is fallback only.

See `docs/REPO-MAP.md`.

## Files pane (per-person folders)

`popup.ts` lists a customer's images and PDFs from `GET /drive/files/ws?customerId=<phone>` and groups them by document tag. It shows only the files of the person the operator opened (`personId` equals that profile's id); files of other people on the same phone are hidden. Files not filed under anyone yet, or under a person not on this phone (people are the profiles in the popup's customer list that share the phone), sit behind a "Show files not sorted yet" button. The pane is read-only: moving files between people is done in Hub. Contract: `docs/contracts/person-folders.md`.

The MCP `list_files` task follows the same rule (`pickListedFiles` in `packages/cc-wss/src/wss-session.ts`): with a `profileId` it returns only that person's files, never another family member's, and only counts unsorted files unless the agent passes `includeUnsorted` after asking the operator. See `docs/mcp-browser.md`.

## Fields to check after a fill

After a fill, `popup.ts` shows a "Check these (n)" box (`#results-review`) for filled records that the kernel marked `needsReview`, with the reason (value may be misread, chosen by a rule, matched by label on an untaught form, matched by AI). It also outlines those fields on the page in amber (`data-cc-review`). An outline goes away when the operator edits that field, on Undo, before the next fill, and when the popup moves to another tab or page; the page's own inline outline is put back. Contract: `docs/contracts/fill-review-marks.md`.

## Pause at OTP or CAPTCHA

The fill never types an OTP or CAPTCHA. When one is waiting, the popup says to enter it on the page (and press its Verify button). Once the operator has done that and new fields appear, the service worker fills only those new fields; nothing filled before is written again. The toolbar badge shows how many were filled, and the popup shows the summary (and any fields to check) the next time it opens on that tab. Decision: `docs/decisions/fill-human-pause.md`.
