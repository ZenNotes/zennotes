#!/usr/bin/env bash
# Builds the ZIP that is uploaded to OpenAI's plugin directory for ChatGPT and
# Codex. The upload wants exactly one plugin at the archive's root, and it does
# not say which manifest it reads when a folder holds several. So the archive
# carries the one manifest written for it (plugin.json, with the com.openai
# block) and none of the other agents' manifests.
set -euo pipefail

cd "$(dirname "$0")/.."

out="${1:-dist/zennotes-openai.zip}"
plugin="plugins/zennotes"

stage="$(mktemp -d)"
trap 'rm -rf "$stage"' EXIT

cp "$plugin/plugin.json" "$plugin/LICENSE" "$plugin/README.md" "$stage/"
# Real files, not links, and no stray Finder files: the upload refuses those.
cp -RL "$plugin/skills" "$stage/skills"
cp -RL "$plugin/assets" "$stage/assets"
find "$stage" -name .DS_Store -delete

mkdir -p "$(dirname "$out")"
out_abs="$(cd "$(dirname "$out")" && pwd)/$(basename "$out")"
rm -f "$out_abs"
(cd "$stage" && zip -q -r -X "$out_abs" plugin.json LICENSE README.md skills assets)

echo "Wrote $out"
