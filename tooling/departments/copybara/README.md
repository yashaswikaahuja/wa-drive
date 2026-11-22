# Department repos sync (Copybara)

The private monorepo is the source of truth. Each department repo holds a generated copy of that department's code. [Copybara](https://github.com/google/copybara) moves changes in both directions.

| Direction | Trigger | What happens |
|-----------|---------|--------------|
| Export | every push to `master` | `export.mjs` builds the department tree from a clean LF checkout of the commit. Copybara commits it to the department repo's `main` with `GitOrigin-RevId: <monorepo sha>` in the message. A commit that does not change a department is skipped. |
| Import | every 30 minutes, or run the workflow by hand | Every open department PR with the `import` label becomes a PR in the monorepo. Copybara finds the baseline from the `GitOrigin-RevId` on the PR's parent commit and rebases the change onto `master`. Only files inside the department's own units come across, never generated files, CI, root config or `.env` files. The author is kept. |

The employee does not merge in the department repo. After the monorepo PR is merged, the next export brings the change to department `main`, and the department PR can be closed.

## Files

- `copy.bara.sky` is generated from `departments.json` and must not be edited by hand. Regenerate it with `node tooling/departments/copybara.mjs gen`. CI fails when it is stale.
- `../copybara.mjs` contains the generator plus the `export` and `import` commands. The workflow calls them.
- `run-wsl.sh` runs Copybara from Windows through WSL. See the testing section below.
- `.github/workflows/departments-sync.yml` is the CI workflow.

## One-time setup

1. Create a fine-grained personal access token. It needs repository access to `wa-drive` and the five `cybercontrol-*` repos, with **Contents: read and write** and **Pull requests: read and write**. Store it as the repository secret `DEPARTMENT_SYNC_TOKEN` in `wa-drive` only. Never add it to a department repo.
2. Create a label named `import` in each department repo.
3. Protect `main` in each department repo so only the token's account can push to it. On a personal account, branch protection for private repos needs GitHub Pro.
4. Give employees **Write** on their own department repo only, so they can push branches, open PRs and add the label.

## Security notes

- Import PRs run monorepo CI. An imported change can only touch files inside the department's own units, but tests in those units do run. Keep deploy and production secrets in GitHub environments that need approval, not as plain repository secrets.
- Review import PRs like any outside contribution.

## Testing locally (Windows)

Copybara needs Java 25+. Inside WSL, keep a JDK at `~/copybara/jdk` and the release jar at `~/copybara/copybara_deploy.jar`. Check the jar against its published `.sha256` file. Then:

```sh
node tooling/departments/copybara.mjs gen
wsl -- bash tooling/departments/copybara/run-wsl.sh validate tooling/departments/copybara/copy.bara.sky
# export one department into a throwaway bare repo instead of GitHub
node tooling/departments/copybara.mjs export backend --dest file:///tmp/cb/backend.git --copybara "wsl -- bash tooling/departments/copybara/run-wsl.sh"
```
