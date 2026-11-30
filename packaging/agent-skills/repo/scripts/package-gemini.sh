#!/usr/bin/env bash
# Builds the archive Gemini CLI installs from a GitHub release. Gemini wants
# gemini-extension.json at the archive's root, which the repository's layout
# (plugins/zennotes/...) does not give it.
set -euo pipefail

cd "$(dirname "$0")/.."

out="${1:-dist/zennotes-gemini.tar.gz}"
plugin="plugins/zennotes"

stage="$(mktemp -d)"
trap 'rm -rf "$stage"' EXIT

cp "$plugin/gemini-extension.json" "$plugin/LICENSE" "$stage/"
# Real files, not links: Gemini copies an installed extension file by file.
cp -RL "$plugin/skills" "$stage/skills"

mkdir -p "$(dirname "$out")"
tar -czf "$out" -C "$stage" gemini-extension.json LICENSE skills

echo "Wrote $out"
