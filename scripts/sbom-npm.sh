#!/bin/sh
set -eu

# Generates a CycloneDX SBOM from the npm lockfile only. The manifest files are
# copied into a temporary directory so that nested projects in this repository
# (.next/, whisper-service/, native-host/) are not picked up by the scanner.
if [ "$#" -ne 2 ]; then
  echo "usage: sbom-npm.sh <source-dir> <output-file>" >&2
  exit 64
fi

source_dir=$1
output_file=$2
cdxgen_version=12.9.3

work_dir=$(mktemp -d)
trap 'rm -rf "$work_dir"' EXIT

cp "$source_dir/package.json" "$source_dir/package-lock.json" "$work_dir"/

npx --yes "@cyclonedx/cdxgen@$cdxgen_version" \
  -t js \
  --no-install-deps \
  --spec-version 1.6 \
  -o "$output_file" \
  "$work_dir"
