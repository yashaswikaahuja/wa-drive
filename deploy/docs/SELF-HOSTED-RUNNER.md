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
