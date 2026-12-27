# @cc/wss

CyberControl service-worker WSS client - reconnect, session, ws-client

<!-- generated:start (tooling/departments/readmes.mjs, do not edit by hand) -->
- **Package:** `@cc/wss` (library)
- **Department:** extension
- **Depends on:** no other workspace packages
- **Used by:** `apps/extension`
- **Entry points:** `.`, `./reconnect-manager`, `./ws-client`, `./wss-session`
- **Scripts:** `typecheck`, `test`, `build`
<!-- generated:end -->

## Purpose and rules

Service-worker side of the extension's socket to extension-service: connect and reconnect, session state, and the `browser_task` handlers the MCP tools run (`wss-session.ts`).

- `list_files` is per person. With a `profileId`, `pickListedFiles` returns only files whose `personId` is that profile. Files filed under another person on the phone are dropped and counted in `otherPeopleCount`; files with no person are counted in `unsortedCount` and listed (with `unsorted: true`) only when the task carries `includeUnsorted`. A shared family phone must never hand the agent a sibling's document. Contract: `docs/mcp-browser.md`.
- `upload_file` (and the popup's drag or click placement, both `runUploadFile`) reads the target box's `CcUploadRule` in the page and, for a Hub `fileId`, asks `/drive/download/:fileId?fit=1&...` for a copy fitted to it (`fitQuery`, `readUploadRuleInPage`). The result carries `uploadRule` and `fit` (the `X-CC-Fit` header). `fit: false` places the stored file. URL and base64 sources are not fitted. Contract: `docs/contracts/drive-download-fit.md`.
- `upload_file` only accepts a Hub file id, an http(s) URL or capped base64, never a computer path, and never submits the form.
- `read_form` fields carry `disabled`, `heading` and `domIndex` (roadmap 2B.1). Contract: `docs/mcp-browser.md`.
- No business planning here. The server decides what to fill; this package carries tasks and replies.
- `click` reports tabs and popup windows the press opened (`chrome.tabs.onCreated` with `openerTabId`, waiting up to 0.7 s) in the result's `tabs`, and counts the click as `ok` (roadmap 2B.0, live test F3). Contract: `docs/mcp-browser.md`.
- A task that names a `tabId` runs on that tab or not at all (`pickWebTab`, `pickTaskTab` return null, the task answers `no_tab`). Falling back to the active tab once sent an upload to an unrelated page the operator had switched to.
- `fill_form` reports every box it was given (#466 S38): a box refused by the page-side secret list (CAPTCHA, OTP, password, CVV, card number, a bare "PIN"; "Pin Code" is filled) comes back `skipped` with `human_gate:secret`, and when the page script throws or the frame goes away mid-fill every box of that frame comes back `failed` with the error (`fill_threw: ...` or `page_script_no_result`). Before this, such boxes had no record at all.
- `read_form` also returns `semanticFormKey` (the extractor's `s_<hash>`), so the server pipeline records into the same Mappings entry as the in-page fill (#466 S38).
- `continueAfterHumanGate(sender, token)` (roadmap 2.3) runs the fill again after an OTP/CAPTCHA, for new controls only. It accepts only this extension's top frame of the armed tab with the stored one-use token (30-minute limit), plans and saves over the socket directly, stores `ccHumanPauseResult:<tabId>` for the popup and sets the toolbar badge. Decision: `docs/decisions/fill-human-pause.md`.
- Browser tasks refuse the Hub's Settings page (`/app/settings`), where AI-app requests are approved, so an AI driving this Chrome can't approve its own access (#566, #567 reviews). The rules are in `hub-settings.ts` (`CcHubSettings`, tested in `hub-settings.test.ts`); `runBrowserTask` calls `guardBrowserTask` just before each task. It refuses with `hub_settings_blocked` when the target tab's address or pending address is Settings, or when **any frame** of the tab is (another page could embed the Hub; the frame addresses are read with one `allFrames` script). `open_url` refuses that address. With no `tabId`, a task is refused if either tab picker would choose Settings. The path is decoded and repeated slashes count. `list_tabs`, `focus_tab`, `close_tab` and `list_files` are exempt. If the check itself fails, the task is refused (`tab_check_failed`). Hub hosts: every host under `cybercontrol.fun`, `frontend-*.vercel.app`, `localhost` and `127.0.0.1`; a Hub on any other domain must be added to `HUB_EXTRA_HOSTS`. Contract: `docs/mcp-browser.md`.
- `read_form` buttons carry `enabled`, `intent` and `heading`; OTP and CAPTCHA controls are listed with `humanOnly: true` and `click` refuses them (`human_only`). Contract: `docs/mcp-browser.md`.
