# Fill review marks (roadmap 2.2)

After a fill, the popup lists the fields the operator should check and outlines them on the page.
A field is marked when its value came from a doubtful source. Nothing is blocked: the fill runs as
before, and records keep the result the page reported.

## Extension → service (`fill_request` over WSS)

New optional field on the existing message:

```json
"profileMeta": { "dob": { "confidence": 0.55, "needsReview": false }, "father_name": { "confidence": 0.9, "needsReview": true } }
```

- Built by `packages/cc-orchestrator/src/sequential-kernel-fill.ts` from the profile's `data` entries.
- Only `confidence` and `needsReview` travel, never the values. Every stored key is listed
  (`confidence: null` when unknown) so the server knows which aliases have a value of their own.
- `packages/cc-background/wss-manager` forwards it from `WSS_FILL_REQUEST` unchanged.
- An older extension that does not send it gets no `profile_flagged` marks. Nothing else changes.

## Service → extension (`fill_mapping`)

Owner: `apps/extension-service/src/ws/fill-review.ts` (pure), called from `buildFillMapping`.

- `reviewKeys: string[]`: profile keys whose value has `needsReview: true` or `confidence < 0.7`
  (`REVIEW_CONFIDENCE`). Also the names a mapping may read that value under, when the profile
  stores nothing of its own there: the `-`/`_` spelling (`email-id`, `email_id`) and the mapping
  aliases (`PROFILE_KEY_ALIASES` in `src/ws/fill.ts`, e.g. `mobile` and `phone`).
- On each `mapping[selector]` and `filledBySource[selector]` that should be checked:
  `needsReview: true` and `reviewReason`. Other entries are unchanged.

## Record fields (extension)

The kernel adds `needsReview: true` and `reviewReason` to records with `result: 'filled'`, after
both fill passes. The first rule that matches wins:

| `reviewReason` | When |
|----------------|------|
| *(server reason)* | The server put a `reviewReason` on the mapping entry. |
| `profile_flagged` | The entry's profile key (or its base: `dob__day` → `dob`) is in `reviewKeys`. Server reason too. |
| `conditional_guess` | Server only: a choice set by a conditional rule (`wss-conditional`), not by a profile value. |
| `ai_match` | Mapped by the semantic-map AI on the client (`server-ai`). |
| `guessed_match` | Client label match (`label-primary`) where the extractor's `canonicalKey` is not the same key. |

Taught maps, DOB splits of a trusted DOB, and label matches that agree with the extractor's
`canonicalKey` are not marked.

## Popup

`apps/extension/popup.ts`:

- A "Check these (n)" box in the fill summary (`#results-review`) with each label and the reason.
- An amber outline on each field in the page (`data-cc-review` attribute). The page's own inline
  outline is saved and put back.
- An outline is removed when the operator edits that field, on Undo, and before the next fill. When
  the operator switches to another tab or page, or fills in another tab, the previous tab's outlines
  are removed too. Marks are applied only if the popup still tracks that tab and the page is the same document that was filled: the popup stamps a random token on the page before the fill (`__ccFillDocToken`) and the marker checks it, so a page the tab moved to, even on the same site, is left alone.
