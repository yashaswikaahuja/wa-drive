# @cybercontrol/svc-knowledge



<!-- generated:start (tooling/departments/readmes.mjs, do not edit by hand) -->
- **Package:** `@cybercontrol/svc-knowledge` (library)
- **Department:** extension-service
- **Depends on:** no other workspace packages
- **Used by:** `apps/extension-service`, `packages/svc-ai-mapper`, `packages/svc-fill-planner`, `packages/svc-learning`, `packages/svc-runtime`, `packages/svc-session`, `packages/svc-teach`
- **Entry points:** `.`, `./db-adapter`, `./store-adapter`
- **Scripts:** `build`, `typecheck`, `test`
- **Source folders:** `src/semantic/`
<!-- generated:end -->

## Purpose and rules

Server-side knowledge storage. It owns:

- **Knowledge records** (`knowledge_records`): versioned field mappings, adapters and rules with scope (portal, form, organization). Only `active` and `validated` records drive fill plans; AI output starts as `draft`.
- **Semantic memory** (`src/semantic/`, migration `apps/extension-service/migrations/005_pgvector_semantic.sql`, #367):
  - `mapping_memory` plus `semantic_embeddings` (pgvector). Lookup order: exact field signature, then vector neighbours, then `judgeMappingCandidates` (similarity threshold plus margin over the runner-up). `resolveFieldMappings` batches all misses into one embedding call.
  - Address intelligence tables (`address_*`): candidate addresses, evidence (distinct profiles, application prints, employee confirmation), conflicts and audit. Storage only; no route uses it yet.
  - `createOpenRouterEmbedder` / `getSemanticMemory()`: OpenRouter `/embeddings`, `openai/text-embedding-3-small` by default. Off unless `SEMANTIC_MEMORY_ENABLED=1`; settings in `deploy/docs/PGVECTOR.md`.
  - `rememberPromotedMapping` copies a promoted `field_mapping` record into memory. Plan steps from memory carry `semantic:<uuid>` record ids, and `recordSemanticOutcome` takes their fill feedback.
  - `rememberTaughtMapping` / `forgetTaughtMapping`: operator edits in the admin mappings page add or reject a memory entry. `taughtFieldQuery` builds the same query `/semantic-map` uses for that field, so a taught mapping is an exact hit later. `rejectMapping` marks an entry rejected and keeps the row.
- **Mapping observations**: per-form journal of what each plan step did.

Rules:

- `knowledgeStore.update(id, changes)` supersedes the record and writes a new version with a new id. The status stays the same unless `changes.status` is given. (It used to default to `active`, which turned any draft update into an unchecked promotion.)
- PostgreSQL rows are the source of truth. Embeddings are a rebuildable index, versioned by model and source text.
- Every semantic read and write is scoped to one workspace. Never query across workspaces.
- Never embed identity data. `fieldSourceText` and `addressSourceText` reject Aadhaar, PAN and phone patterns.
- `src/semantic/schema.ts` embeds the 005 migration for the bundled service. Change the migration file, regenerate `schema.ts`; `test/semantic.test.mjs` fails on drift.
- Tests: `pnpm test`. Set `SEMANTIC_TEST_DATABASE_URL` to a throwaway pgvector database to run the integration test.
