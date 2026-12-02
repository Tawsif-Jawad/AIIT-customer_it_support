#!/bin/sh
set -eu
if [ "$#" -ne 2 ]; then
  echo 'Usage: build-pilot-bundle.sh <commit> <new-absolute-zip-path>' >&2
  exit 2
fi
commit=$(git rev-parse --verify "$1^{commit}")
case "$2" in
  /*.zip) ;;
  *) echo 'Output must be an absolute .zip path' >&2; exit 2;;
esac
if [ -e "$2" ]; then
  echo 'Output already exists' >&2
  exit 2
fi
git archive --format=zip --prefix=AIIT-Windows-Pilot/ --output="$2" "$commit" --   apps/worker/src/agent-cli.ts apps/worker/src/device-agent.ts packages/shared/src   scripts/windows package.json pnpm-lock.yaml
shasum -a 256 "$2"
