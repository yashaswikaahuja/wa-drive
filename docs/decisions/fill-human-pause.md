# Pause a fill at OTP or CAPTCHA and continue after it (roadmap 2.3)

## Problem

Many portals put an OTP or CAPTCHA in the middle of a form. Fields after it often appear only once
the operator has typed the code (and pressed the portal's Verify button). Today the fill skips the
OTP/CAPTCHA box (it never types into it), finishes, and the new fields stay empty. The operator has
to press Fill again, which rewrites every field, including ones they corrected.

## Decision

The fill never types an OTP or CAPTCHA. It stops there and continues by itself once the operator
has entered it.

1. **Report the wait.** After a fill, every OTP or CAPTCHA box that is on screen and empty gets a
   record `result: 'waiting_human'`, `failReason: 'otp' | 'captcha'`. The popup says what to do.
2. **Arm a watcher in the page.** The kernel run stores
   `chrome.storage.session['ccHumanPause:<tabId>'] = { token, profileId, seenSelectors, depth }` and
   injects a watcher (extension's isolated world, top frame) with the same random token.
3. **Wait for the operator.** The watcher fires once, when every waiting code box has a value (or was removed)
   and new usable form controls have appeared (new, or visible and enabled only now), then 1.5 s
   without page changes. It gives up after 20 minutes. A navigation ends it with the page.
   `seenSelectors` holds only controls that were visible and enabled at arm time, so fields
   pre-rendered hidden or disabled until Verify are still filled by the continuation.
4. **Continue in the service worker.** The watcher sends `CC_HUMAN_GATE_DONE { token }`. The
   service worker checks the sender (this extension, that tab, top frame) and the token, deletes the
   stored state (one use), and runs the fill again with `continueFrom: { seenSelectors }`: only
   controls that were not on the page before are planned and filled. Nothing already filled is
   written again.
5. **Show the result.** The service worker stores a short summary in
   `ccHumanPauseResult:<tabId>` and sets the toolbar badge to the number filled. The popup shows it
   the next time it opens on that tab.

A continuation can arm again for a second OTP, up to 3 times per fill.

**Mid-fill pause.** Many portals (Bihar ServicePlus) open an OTP overlay as soon as the mobile
number is typed, with the OTP box, a CAPTCHA box and a Validate button, and close it after
Validate without adding fields. So the fill loop (`install-sequential.ts`) asks
`window.__ccFillPauseCheck()` before each field. The check (installed by `executeFill`) is true
when an empty OTP/CAPTCHA text box is visible that was not visible when the fill started (a
CAPTCHA at the end of the form does not count). The fill stops there, skips the drift re-plan,
and arms the watcher with only the filled fields as seen. The watcher then waits only on the boxes
that caused the pause: a CAPTCHA that was on the page from the start belongs to the final submit
(Bihar's "Word verification" above Proceed), so it is still reported as waiting but does not hold
the rest of the form back. The watcher continues once those boxes have been typed into and either
new fields appeared or the boxes are hidden again (the overlay closed). The continuation fills the
remaining empty fields.

If the portal's Verify button loads a new page, the watcher ends with the old page and nothing
continues. That page has nothing filled yet, so the operator presses Fill there as usual.

## Why the service worker, not the popup

An MV3 popup closes as soon as the operator clicks into the page to type the code, and its state is
lost. The service worker can already run a fill (`runExtensionFill` for MCP), so the continuation
runs there. It plans over the WSS session directly (`requestFillPlan`), because a
`chrome.runtime.sendMessage` from the service worker does not reach its own listeners.

## Rejected

- **Keep the popup open and wait.** It closes on the first click into the page.
- **Fill again from scratch after the OTP.** It overwrites fields the operator corrected after the
  first fill (roadmap 2.2 asks them to check fields).
- **Poll the page from the service worker.** Needs a timer per tab and still has to tell new fields
  from old; the page already knows when controls appear.
- **Read or solve the CAPTCHA, or read the OTP from WhatsApp.** Not done: the operator enters it.

## Safety

- Any new Fill on the tab first stops an earlier watcher and deletes its state, so an old pause
  cannot later rewrite what that fill or the operator set.
- A continuation fills only new controls that are still empty and editable (no value, no chosen
  option, no checked radio, not read-only or disabled). It never overwrites a value.
- The state is stored before the watcher arms; if storing fails, nothing is armed and the popup
  asks the operator to press Fill again instead of promising a continuation.
- New controls are told apart by element and id/name, so a re-render of the same controls does not
  fire the continuation.
- The service worker runs one continuation per tab at a time, waits up to 8 s for the socket after
  waking, checks that the sender's page URL is the one that armed (single-page apps), and writes a
  failure result the popup shows ("Press Fill again").
- The token is 18 random bytes from `crypto.getRandomValues`, used once; the stored state is per
  tab and expires after 30 minutes. Page scripts cannot call `chrome.runtime.sendMessage` to the
  extension.
- The continuation acts only on the tab that armed it and only on controls that were not there
  before.
- No values are stored in `chrome.storage.session`: only selectors, the profile id and the token.
