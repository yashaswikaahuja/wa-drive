# fill_request page structure (roadmap 2B.1)

Structure the extension sends with every `fill_request`, so the server can plan a form section by
section (`docs/decisions/form-understanding-engine.md`). No profile values travel in these fields.

## Extension → service (`fill_request` over WSS)

Each item of `fields` carries (since 5.93.13):

| Key | Type | Meaning |
|-----|------|---------|
| `disabled` | boolean | The control is locked now (`:disabled` or `aria-disabled="true"`). |
| `heading` | string | Section title before the control, `''` when none was found. |
| `domIndex` | number or null | Position in the extractor's scan order, before the visual sort. |

New optional top-level list `buttons` (since 5.93.14):

```json
{ "buttons": [
  { "selector": "cc-button-41", "label": "Next", "intent": "next", "enabled": false,
    "humanOnly": false, "heading": "J. The details of my family member ..." }
] }
```

- One entry per real button (`button`, `input[type=submit|button]`, `role="button"`) that
  `CcClickControl.list` sees on screen, at most 60. Links, class cells and labels are left out.
- `intent`: `next`, `save_next`, `previous`, `verify`, `send_otp`, `submit`, `preview`, `save`,
  `search`, `upload`, `reset`, `cancel`, `login`, `captcha`, `other`. A hint from the button's words.
- `humanOnly: true` marks OTP and CAPTCHA controls. The extension never presses them.
- `selector` is a handle for this read only. It changes when the page changes.
- `packages/cc-background/wss-manager` forwards `buttons` from `WSS_FILL_REQUEST` unchanged.
- An older extension sends no `buttons`; the server must treat a missing list as "unknown", not "none".
- The service ignores `buttons` today. Pressing an advance-only Next on the server's instruction is
  roadmap step 3.
