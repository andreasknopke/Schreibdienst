#!/bin/sh
set -eu

# Generates a CycloneDX SBOM for a pip requirements file. uv resolves the
# transitive dependency tree (without downloading wheels) so the SBOM lists more
# than just the five pinned top-level packages.
if [ "$#" -lt 2 ] || [ "$#" -gt 4 ]; then
  echo "usage: sbom-python.sh <source-dir> <output-file> [project-name] [project-version]" >&2
  exit 64
fi

source_dir=$1
output_file=$2
project_name=${3:-$(basename "$source_dir")}
project_version=${4:-latest}
cdxgen_version=12.9.3
python_version=3.10

if ! command -v uv >/dev/null 2>&1; then
  echo "sbom-python.sh requires uv (https://docs.astral.sh/uv/)" >&2
  exit 69
fi

work_dir=$(mktemp -d)
trap 'rm -rf "$work_dir"' EXIT

cp "$source_dir/requirements.txt" "$work_dir/requirements.in"
(
  cd "$work_dir"
  uv pip compile requirements.in \
    --python-version "$python_version" \
    --python-platform linux \
    --no-header \
    --no-annotate \
    --quiet \
    -o requirements.txt
)

npx --yes "@cyclonedx/cdxgen@$cdxgen_version" \
  -t python \
  --no-install-deps \
  --spec-version 1.6 \
  --profile license-compliance \
  --project-name "$project_name" \
  --project-version "$project_version" \
  -o "$output_file" \
  "$work_dir"
