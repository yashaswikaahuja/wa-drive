## Working rules

These apply to every developer and every AI agent working in this repo.

### Read before you edit
1. Read this file, then the `README.md` of the package you are changing. Do not read other packages unless a contract below requires it.
2. Before using a function, type or file you have not seen, look it up. Do not guess names or signatures.

### Definition of done
A change is not finished until its documentation is updated in the same change:

| You changed | Update |
|-------------|--------|
| Public exports, scripts or behaviour of a package | that package's `README.md` ("Purpose and rules" section; the generated block refreshes itself) |
| A contract with another department (HTTP, WSS, shared types) | `docs/contracts/` and the README of the package that owns the contract |
| Added or removed a package | the package table in this file (`node tooling/departments/readmes.mjs`) |
| A decision future developers would ask "why" about | a short note in `docs/decisions/` |
| Work you could not finish | `docs/handoff/<issue-number>.md`: done, left, branch, gotchas |

CI fails a pull request that changes a package's `src/` or `package.json` without touching its `README.md`. If the change truly has no documentation impact, put `no-doc-impact: <reason>` in the pull request description.

### Boundaries
- Stay inside this repo. Never import from, copy from, or describe code of another department. If you need something from them, open an issue describing the contract you need.
- Do not edit the generated block of a README by hand. Edit the text outside it.
- The browser extension observes and acts. Planning, mapping, knowledge and learning live on the server.

### Safety
- Never commit secrets, `.env` files, customer data, or identity numbers (Aadhaar, PAN, phone). Use `.env.example` for names only.
- Never put customer data in logs, docs, handoff notes or test fixtures.
- Do not run destructive commands (force push, hard reset, dropping data) without being asked.

### Keep context small
- Prefer a symbol search or a README over reading whole files.
- Summarise long tool output instead of pasting it into notes.
