# @cybercontrol/svc-ai-mapper



<!-- generated:start (tooling/departments/readmes.mjs, do not edit by hand) -->
- **Package:** `@cybercontrol/svc-ai-mapper` (library)
- **Department:** extension-service
- **Depends on:** `packages/svc-knowledge`, `packages/svc-fill-planner`
- **Used by:** `apps/extension-service`, `packages/svc-runtime`
- **Entry points:** `.`
- **Scripts:** `build`, `typecheck`, `test`
<!-- generated:end -->

## Purpose and rules

Maps form fields the planner could not map to profile keys. Server only; the extension never calls an AI.

- `setAiTap(fn)` (#466 S39): an observer that gets the request and the answer of every `callAIForWorkspace` call. extension-service uses it for the run trace. The tap must not throw and never changes the call.
- `callAIForWorkspace` (#466 S2): the provider request has a timeout (`AI_TIMEOUT_MS`, default 60 s), so a stuck provider fails visibly. The result carries `finishReason`, where `length` means the answer was cut at `max_tokens`. Callers pass `maxTokens`; the server pipeline sizes it per batch.
`mapUnknownFields(request)`:

1. **Semantic memory first** (`src/semantic-recall.ts`, #367), when `SEMANTIC_MEMORY_ENABLED=1`. Eligible fields are looked up with `resolveFieldMappings` from svc-knowledge. An exact signature hit becomes an `auto_accept` candidate. A similar (vector) hit becomes `needs_confirmation`, unless `SEMANTIC_AUTO_ACCEPT=1`. Hits carry `knowledgeRecordId: semantic:<uuid>`.
2. **AI for the rest** (`mapUnknownFieldsWithAI`): classify, rate-limit (10 per minute per portal, or per workspace when there is no portal; 60 globally), prompt, evaluate confidence, and store each result as a `draft` knowledge record with `field_context` (label, section, input type, options). Promotion later uses that context, so the memory signature matches future lookups.

Rules:

- Any memory failure (no pgvector, embedding API down) sends every field to the AI. The AI path must keep working with memory off.
- AI results are always `draft`. Promotion happens in svc-learning after verified fills, never here.
- `resolveFieldType` and `optionLabels` (`src/field-type.ts`) are shared by both steps; keep them in sync with what the AI step stores.
- Tests: `pnpm test` (`test/semantic-recall.test.mjs`, no database needed).
