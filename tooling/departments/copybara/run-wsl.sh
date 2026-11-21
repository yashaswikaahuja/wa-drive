#!/usr/bin/env bash
# Runs Copybara inside WSL for Windows developers:
#   node tooling/departments/copybara.mjs export backend --copybara "wsl -- bash tooling/departments/copybara/run-wsl.sh"
# - converts Windows paths (C:/...) in arguments to WSL paths
# - copies any origin folder on the Windows drive to the Linux filesystem first, because WSL reports every
#   file on /mnt/c as executable and Copybara would commit them as mode 100755
# Expects Copybara at $COPYBARA_JAR (default ~/copybara/copybara_deploy.jar) and Java 25+ at $JAVA
# (default ~/copybara/jdk/bin/java, else java on PATH). CI uses the Linux runner directly, not this script.
set -euo pipefail
JAR="${COPYBARA_JAR:-$HOME/copybara/copybara_deploy.jar}"
JAVA="${JAVA:-$HOME/copybara/jdk/bin/java}"
[ -x "$JAVA" ] || JAVA=java

stage=""
cleanup() { [ -n "$stage" ] && rm -rf "$stage"; }
trap cleanup EXIT

args=()
for a in "$@"; do
  pre=""
  case "$a" in file://*) pre="file://"; a="${a#file://}" ;; esac
  if [[ "$a" =~ ^[A-Za-z]:[\\/] ]]; then a="$(wslpath -u "$a")"; fi
  if [ -d "$a" ] && [[ "$a" == /mnt/* ]]; then
    stage="$(mktemp -d)"
    cp -r --no-preserve=mode "$a/." "$stage/"
    a="$stage"
  fi
  args+=("$pre$a")
done

# The monorepo checkout on /mnt/c is owned by the Windows user.
export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=safe.directory GIT_CONFIG_VALUE_0='*'
"$JAVA" -jar "$JAR" "${args[@]}"
