#!/usr/bin/env bash
# Job-completed hook for the self-hosted Actions runner (deploy/docs/SELF-HOSTED-RUNNER.md).
# GitHub-hosted runners are thrown away after each job; a self-hosted one keeps its home directory,
# so the SSH keys the workflows write there (AWS_MVP_SSH_KEY, DEPLOY_SSH_KEY) would stay on disk.
# Set in ~/actions-runner/.env:  ACTIONS_RUNNER_HOOK_JOB_COMPLETED=/home/<user>/actions-runner/runner-job-cleanup.sh
rm -f "$HOME/.ssh/aws.pem" "$HOME/.ssh/id_deploy"
rm -f /tmp/vm.env /tmp/ts-access /tmp/ts-devices.json 2>/dev/null || true
exit 0
