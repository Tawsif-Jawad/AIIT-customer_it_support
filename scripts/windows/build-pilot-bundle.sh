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
git archive --format=zip --prefix=AIIT-Windows-Pilot/ --output="$2" "$commit" -- \
  apps/worker/src/agent-cli.ts apps/worker/src/device-agent.ts apps/worker/src/bounded-cleanup.ts \
  packages/shared/src scripts/windows package.json pnpm-lock.yaml
python3 - "$2" "$commit" <<'PYZIP'
import hashlib
import json
import sys
import zipfile

with zipfile.ZipFile(sys.argv[1], 'a', compression=zipfile.ZIP_DEFLATED) as archive:
    files = {item.filename: hashlib.sha256(archive.read(item)).hexdigest()
             for item in archive.infolist() if not item.is_dir()}
    manifest = {'sourceCommit': sys.argv[2], 'windowsArchitectures': ['x64', 'arm64'],
                'nodeMajor': 26, 'signing': 'unsigned-source-pilot', 'filesSha256': files}
    archive.writestr(zipfile.ZipInfo('AIIT-Windows-Pilot/INTEGRITY.json'),
                     json.dumps(manifest, indent=2, sort_keys=True) + '\n')
PYZIP
shasum -a 256 "$2"
