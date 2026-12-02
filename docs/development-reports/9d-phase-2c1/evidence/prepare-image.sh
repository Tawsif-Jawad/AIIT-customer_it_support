#!/bin/sh
set -eu
: "${AIIT_2C1_LAB:?Set to a fresh directory created with mktemp -d /tmp/aiit-2c1.XXXXXX}"
reviewer="../m9d-reviewer-workspace"
launcher="../m9d-endpoint-lab/bin/boot-endpoint"
for file in build_endpoint_image.py endpoint.py init endpoint-packages.lock; do
  mkdir -p "$AIIT_2C1_LAB/builder"
  cp "$reviewer/socc/live-lab/endpoint/$file" "$AIIT_2C1_LAB/builder/"
done
mkdir -p "$AIIT_2C1_LAB/bin"
cp "$launcher" "$AIIT_2C1_LAB/bin/"
# This branch uses the bounded cache 1.0.0 and has no reviewer-only pilot manifest.
sed -i '' "/^    'packages\/shared\/src\/cleanup-pilot-manifest.ts',/d" "$AIIT_2C1_LAB/builder/build_endpoint_image.py"
python3 "$AIIT_2C1_LAB/builder/build_endpoint_image.py" --aiit-root "$PWD" \
  --out "$AIIT_2C1_LAB/image" --cache "$reviewer/apk-cache"
