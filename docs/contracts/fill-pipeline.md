# Fill pipeline (extension-service)

Decision: `docs/decisions/form-fill-pipeline.md`.

## HTTP

`POST /api/pipeline/run` with an operator JWT. The same route is served at
`POST /api/browser-task/pipeline/run`, which the production nginx already forwards to the
extension-service; `/api/pipeline` needs its own `location` in the host's nginx config
(`deploy/compose/nginx-mvp.conf` on the AWS host, not in the repo) before it is reachable.

```json
{ "profileId": "<uuid>", "tabId": 123 }
```

`tabId` is optional (same tab choice as `read_form`). 200 when the run happened, 409 when it
could not start (`no_extension_connected`, `read_form_failed`, `no_fields`,
`profile_not_found`), 400 without `profileId`.

## MCP

Tool `fill_pipeline` with the same arguments; the result is the same JSON.

## Result

```json
{
  "ok": true,
  "url": "https://register.eshram.gov.in/#/user/self",
  "formKey": "register.eshram.gov.in/#/user/self::aadhaar e kyc",
  "model": "<model or null>",
  "filled": 3, "failed": 0, "asked": 1,
  "fields": [
    { "label": "Aadhaar Number (Part 2)", "section": "Aadhaar e-Kyc", "selector": "#aadhaar2",
      "result": "filled", "profileKey": "aadhaar_number", "relation": "slice(5-8)",
      "value": "6***", "source": "ai" }
  ],
  "questions": [ { "label": "I agree ...", "selector": "#consent", "why": "declaration: the operator reads and ticks it" } ],
  "notes": []
}
```

- `result`: `filled`, `failed` (typed but did not land after one repair), `asked` (no value or
  the guard refused it), `skipped` (never filled by the pipeline).
- `value` is always masked. Full values are never returned.
- `source`: `saved` (a **confirmed** step of this workspace's plan for the form), `ai`, `rules`.
  `review: true` marks an AI choice that follows from the form, not the profile.
- Plan steps carry `concept` (what the box asks for) and, for `ask`, `askKind`: `no_profile_concept`
  or `ambiguous` (#466).

- `context` (#466): how much of the form the AI saw and answered: `{ boxesOnPage, assessed, batches, aiCalls, retried, notAssessed, longOptionLists }`, or `null` when no AI ran. A box the AI never answered is `asked` with reason "the AI gave no answer for this box".

## Browser tasks used

`read_form`, `fill_form`, and `snapshot` (viewport) when `PIPELINE_VISION_MODEL` is set. No new
extension task; works with extension 5.93.x.

## Storage

Table `form_pipeline_plans (workspace_id, form_key, steps jsonb, status, version, runs,
clean_runs, updated_at)`, migration `006_form_pipeline_plans.sql`, also ensured at boot. Each
step in `steps` carries `confirmed` (boolean). Runs write `confirmed: false` only; an
unconfirmed step is sent back to the AI as `previous`, never reused as is (#466 S33).
