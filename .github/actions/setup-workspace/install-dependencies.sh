#!/usr/bin/env bash
set -euo pipefail

if [[ "${PNPM_CACHE_RESTORE_OUTCOME:-success}" != "success" && "${PNPM_CACHE_RESTORE_OUTCOME:-success}" != "skipped" ]]; then
  echo "::warning::pnpm cache restoration failed; using a fresh dependency store."
  export pnpm_config_store_dir
  pnpm_config_store_dir=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/bb-pnpm-fallback.XXXXXX")
  if [[ -n "${GITHUB_ENV:-}" ]]; then
    echo "pnpm_config_store_dir=$pnpm_config_store_dir" >> "$GITHUB_ENV"
  fi
fi

if [[ "${TURBO_CACHE_RESTORE_OUTCOME:-success}" != "success" && "${TURBO_CACHE_RESTORE_OUTCOME:-success}" != "skipped" ]]; then
  echo "::warning::Turbo cache restoration failed; clearing incomplete task archives."
  rm -rf .turbo/cache
fi

started=$SECONDS
# Keep native builds within the Linux job budget. pnpm manages downloads.
if [[ "${RUNNER_OS:-}" == Linux ]]; then
  export pnpm_config_child_concurrency="${pnpm_config_child_concurrency:-2}"
fi
# pnpm-workspace.yaml lists arm64 and x64 so a local install can build either
# machine. Actions only needs the runner's CPU. --cpu on this command is not
# enough: a later `pnpm exec` sees the workspace list, treats the other CPU as
# missing, and installs it into the same store before the cache is saved.
# PNPM_CONFIG_SUPPORTED_ARCHITECTURES overrides that list for every pnpm
# command in this job and does not change the committed workspace file.
# Callers can still pass their own --cpu after this.
cpu_args=()
if [[ -n "${GITHUB_ACTIONS:-}" ]]; then
  export PNPM_CONFIG_SUPPORTED_ARCHITECTURES='{"os":["current"],"cpu":["current"]}'
  if [[ -n "${GITHUB_ENV:-}" ]]; then
    printf '%s\n' "PNPM_CONFIG_SUPPORTED_ARCHITECTURES=${PNPM_CONFIG_SUPPORTED_ARCHITECTURES}" >> "$GITHUB_ENV"
  fi
  cpu_args=(--cpu current)
fi
# pnpm 12 has no --fetch-retries* flags; --config.<setting> sets them for this command.
pnpm install --frozen-lockfile --prefer-offline --fetch-timeout=120000 \
  --config.fetch-retries=3 --config.fetch-retry-mintimeout=1000 \
  --config.fetch-retry-maxtimeout=5000 \
  "${cpu_args[@]}" "$@"
if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
  echo "Dependency installation: $((SECONDS - started))s; pnpm restore: ${PNPM_CACHE_RESTORE_OUTCOME:-not requested}; Turbo restore: ${TURBO_CACHE_RESTORE_OUTCOME:-not requested}." >> "$GITHUB_STEP_SUMMARY"
fi
