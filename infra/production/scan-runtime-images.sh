#!/usr/bin/env bash
# Build and scan only the three AIIT production runtime images.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
evidence="$PWD/production-image-evidence"
mkdir -p "$evidence"
git rev-parse HEAD >"$evidence/source-commit.txt"
components=(api web worker)
for component in "${components[@]}"; do
  file="infra/production/$component.Dockerfile"
  if [[ ! -f "$file" || -L "$file" ]] || ! git ls-files --error-unmatch -- "$file" >/dev/null 2>&1; then
    echo "Missing tracked production Dockerfile: $file" >&2
    exit 1
  fi
  # Require literal digests for external sources and allow earlier local stage aliases.
  awk '
    function pinned(ref) { return ref ~ /^[^$[:space:]]+@sha256:[a-f0-9]+$/ && length(ref) - index(ref, "@sha256:") == 71 }
    { sub(/\r$/, ""); if ($0 ~ /\\[[:space:]]*$/ && continuation == 0) {
        continuation = 1
        if (tolower($1) == "from") exit 1
      } else if ($0 !~ /\\[[:space:]]*$/) continuation = 0
    }
    /^[[:space:]]*#[[:space:]]*syntax[[:space:]]*=/ { exit 1 }
    tolower($1) == "from" {
      i = 2
      if ($i ~ /^--platform=/) i++
      ref = $i
      if (ref != "scratch" && !(tolower(ref) in stages) && !pinned(ref)) exit 1
      if (toupper($(i + 1)) == "AS") stages[tolower($(i + 2))] = 1
      from++
    }
    END { if (!from) exit 1 }
  ' "$file" || { echo "Review production Dockerfile base-image pinning: $file" >&2; exit 1; }
done

temp=$(mktemp -d)
trap 'rm -rf -- "$temp"' EXIT
install_tool() {
  local name=$1 version=$2 checksum=$3 archive
  archive="${name}_${version}_linux_amd64.tar.gz"
  curl -fsSL --retry 2 "https://github.com/anchore/$name/releases/download/v$version/$archive" -o "$temp/$archive"
  (cd "$temp" && printf '%s  %s\n' "$checksum" "$archive" | sha256sum -c -)
  tar -xzf "$temp/$archive" -C "$temp" "$name"
}
install_tool grype 0.122.1 f1ba7e2917ee1395618de20a98da0aa7c0fb1788927797651047c50502a37538
install_tool syft 1.57.2 ad92bd3ec1b94a3df01d4d0aec199afa9c42b72e86da436ff5f837914d32706b
"$temp/grype" version >"$evidence/grype-version.txt"
"$temp/syft" version >"$evidence/syft-version.txt"
"$temp/grype" db update
"$temp/grype" db status -o json >"$evidence/grype-db.json"
result=0
for component in "${components[@]}"; do
  image="aiit-production-$component:$(git rev-parse --short=12 HEAD)"
  docker build --pull --platform linux/amd64 -f "infra/production/$component.Dockerfile" -t "$image" .
  docker image inspect "$image" | jq '.[0] | {Id, RepoDigests, Os, Architecture}' >"$evidence/$component-image.json"
  "$temp/syft" "docker:$image" -o cyclonedx-json >"$evidence/$component-sbom.cdx.json"
  GRYPE_DB_AUTO_UPDATE=false "$temp/grype" "docker:$image" -o json --fail-on high >"$evidence/$component-grype.json" || result=1
  jq -e --arg component "$component" '
    if (.matches | type) != "array" then error("Invalid Grype report")
    else {
      component: $component,
      critical: ([.matches[] | select(.vulnerability.severity == "Critical")] | length),
      high: ([.matches[] | select(.vulnerability.severity == "High")] | length)
    } end
  ' "$evidence/$component-grype.json" | tee "$evidence/$component-summary.json"
done
exit "$result"
