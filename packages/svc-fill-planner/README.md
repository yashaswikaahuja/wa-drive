# @cybercontrol/svc-fill-planner



<!-- generated:start (tooling/departments/readmes.mjs, do not edit by hand) -->
- **Package:** `@cybercontrol/svc-fill-planner` (library)
- **Department:** extension-service
- **Depends on:** `packages/svc-knowledge`, `packages/svc-session`
- **Used by:** `apps/extension-service`, `packages/svc-ai-mapper`, `packages/svc-runtime`
- **Entry points:** `.`
- **Scripts:** `build`, `typecheck`, `test`
<!-- generated:end -->

## Purpose and rules

Turns a PageSnapshot plus a profile into an ActionPlan v3.

`deriveProfile`: saved profile values with source `manual`, `document_corrected` or `address_engine`
(address fields the operator ticked after picking an LGD village) replace the document extractions.

`generateFillPlan`: derive scope, validate same-request candidates (`candidate-mappings.ts`), resolve stored mappings (`active`/`validated` knowledge records win over candidates), order by dependencies, build steps, then create the fill session.

When attaching the plan to the session, it passes `stepMeta` for each step: the knowledge record id behind the mapping (none for `ephemeral:` candidates), profile key, action op, mapping status, confidence and scope, and `mapping_disposition`: `confirmed` when the operator confirmed the candidate on this request, `candidate` for other request-scoped candidates, and empty for stored mappings. svc-session needs the record id to send execution feedback to svc-learning; without it, drafts can never be promoted.

Rules:

- Candidates bind by snapshot `node_id` only; selectors from the AI are ignored.
- `needs_confirmation` candidates never become steps on the same request; they are returned in `confirmation_required`.
- The planner does not write knowledge. Learning and promotion happen after execution, in svc-session and svc-learning.
- Tests: `pnpm test`.
