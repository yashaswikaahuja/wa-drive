# Self-hosted Actions runner

GitHub-hosted runners stop when the account's Actions billing fails or the spending limit is hit
("The job was not started because recent account payments have failed..."). That also stops
Deploy, the nightly DB backup and the monitor. Self-hosted runners are not billed, so jobs can run
on the owner's PC instead.

## Switching

Every job uses `runs-on: ${{ vars.CC_RUNNER || 'ubuntu-latest' }}`.

| Repo variable `CC_RUNNER` | Jobs run on |
|---|---|
| unset (default) | GitHub-hosted `ubuntu-latest` |
| `cc-local` | the runner labelled `cc-local` (owner PC, below) |

```sh
gh variable set CC_RUNNER --body cc-local   # use the PC
gh variable delete CC_RUNNER                # back to GitHub-hosted
```

These jobs stay on GitHub-hosted because they install Tailscale or run `sudo` on the runner:
`monitor.yml` (tailnet job), `service-connectivity.yml` (check job), `fix-wa-tailscale.yml`.
`_deploy.yml` only joins the tailnet for the legacy VMs; the AWS targets (`auth: aws`) work here.

### CI-only jobs: `CC_CI_RUNNER`

Pull-request and push checks that need no Docker and no secrets use
`runs-on: ${{ vars.CC_CI_RUNNER || vars.CC_RUNNER || 'ubuntu-latest' }}`:
`architecture-check.yml` (forbidden-deps), `architecture.yml` (all five jobs, including the
Playwright browser tests), `turborepo-safety.yml` (layout-guards, turbo-build, turbo-pipeline),
`package-extension.yml`.

| Repo variable `CC_CI_RUNNER` | Those jobs run on |
|---|---|
| unset | wherever `CC_RUNNER` points |
| `cc-code` | the Codespace runner below |

Everything else stays on `CC_RUNNER` (the owner PC): jobs with service containers or Docker
builds, and every job that holds production secrets (`AWS_MVP_SSH_KEY`, GHCR, deploy keys).

### Docker jobs: `CC_DOCKER_RUNNER`

Jobs that need Docker but no repository secrets (only the job's own `GITHUB_TOKEN`, which can
push to GHCR and expires with the job) use
`runs-on: ${{ vars.CC_DOCKER_RUNNER || vars.CC_RUNNER || 'ubuntu-latest' }}`:
`docker-publish.yml`, `docker-publish-extension.yml`, `docker-publish-frontend.yml`,
`docker-publish-whatsapp.yml` (image builds) and `extension-service-ci.yml` (pgvector service
container).

```sh
gh variable set CC_DOCKER_RUNNER --body cc-code   # once the Codespace has Docker
gh variable delete CC_DOCKER_RUNNER               # back to CC_RUNNER
```

```sh
gh variable set CC_CI_RUNNER --body cc-code   # CI checks on the Codespace
gh variable delete CC_CI_RUNNER               # CI checks back on CC_RUNNER
```

While `CC_RUNNER=cc-local`, jobs wait in the queue when the PC is off and fail after 24 hours.
Scheduled runs (monitor, nightly backup) pile up the same way.

## The runner on the owner PC

| | |
|---|---|
| Name / labels | `yashu-pc-wsl` / `self-hosted, Linux, X64, cc-local, wsl` |
| Where | WSL Ubuntu, `~/actions-runner` (user `yashu`), Docker available to jobs |
| Started by | Windows Task Scheduler task *CyberControl Actions runner* at logon, running `wsl.exe -d Ubuntu -u yashu --exec /bin/bash /home/yashu/actions-runner/cc-start.sh` (restarts `run.sh` if it exits; the running process also keeps WSL from idling out) |
| Log | `~/actions-runner/runner.log`, job logs in `~/actions-runner/_diag/` |
| `.env` | `DOTNET_SYSTEM_GLOBALIZATION_INVARIANT=1` (no libicu, `sudo` needs a password), a Linux-only `PATH` (otherwise WSL appends Windows `node`/`pnpm`), `LANG=C.UTF-8`, and the job-completed hook |
| Job hook | `deploy/scripts/runner-job-cleanup.sh` deletes the SSH keys workflows write to `~/.ssh` (`aws.pem`, `id_deploy`) after every job |

Missing on this machine compared to `ubuntu-latest`: `jq`, `unzip`, libicu, the AWS CLI. Install
them with `sudo apt-get install -y jq unzip libicu-dev` if a job needs them. The nightly DB backup
does not need the AWS CLI installed: it falls back to the `amazon/aws-cli` Docker image.

The repository is private and only the owner pushes to it. Do not keep a self-hosted runner
attached if the repository is made public: anyone opening a pull request could run code on the PC.

## The Codespace runner

| | |
|---|---|
| Name / labels | `code` / `self-hosted, Linux, X64, cc-code` (`cc-code` added with `gh api -X POST repos/yashaswikaahuja/wa-drive/actions/runners/<id>/labels`) |
| Where | a GitHub Codespace (Debian 12, 4 CPUs, 16 GB), user `node`, `/workspaces/actions-runner` |
| Has | git, node, pnpm, jq, gpg, ssh, unzip, libicu, passwordless `sudo` (so Playwright `--with-deps` works) |
| Docker | from the `docker-in-docker` feature in `.devcontainer/devcontainer.json`, after a full rebuild of the Codespace (see below) |
| Missing | the AWS CLI, libnss3 until Playwright installs it |

**Adding Docker to an existing Codespace.** In the Codespace: Command Palette → *Codespaces: Full
Rebuild Container*. `/workspaces` is kept, so `/workspaces/actions-runner` survives, but the
runner process stops. Start it again from a terminal, then check:
```sh
cd /workspaces/actions-runner && nohup ./run.sh > runner.log 2>&1 &
docker run --rm hello-world
```

- A Codespace stops after its idle timeout (30 minutes by default, set in GitHub → Settings →
  Codespaces, up to 240). A running runner does not count as activity. While it is stopped,
  `CC_CI_RUNNER` jobs wait in the queue. Start the Codespace again, or delete the variable.
- Codespace compute counts against the account's monthly allowance: 120 core-hours on GitHub Free
  (180 on Pro), so about 30 hours of this 4-core Codespace. Usage past that is billed, and the
  billing failure that stopped GitHub-hosted runners applies to it too.
- A Codespace unused for 30 days is deleted, and the runner with it.
- Production secrets never go to this runner. Keep it that way: a Codespace is not the owner's
  machine.

### Re-register or remove

```sh
# remove (from WSL)
cd ~/actions-runner && ./bin/Runner.Listener remove --token "$(gh api -X POST repos/yashaswikaahuja/wa-drive/actions/runners/remove-token --jq .token)"
# register again: get a token with
gh api -X POST repos/yashaswikaahuja/wa-drive/actions/runners/registration-token --jq .token
# then (config.sh refuses to start without libicu, so call the listener directly)
DOTNET_SYSTEM_GLOBALIZATION_INVARIANT=1 ./bin/Runner.Listener configure --unattended --replace \
  --url https://github.com/yashaswikaahuja/wa-drive --token <token> --name yashu-pc-wsl --labels cc-local,wsl --work _work
```
