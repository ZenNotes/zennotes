#!/usr/bin/env bash
# Writes one version into every manifest that carries one. The agents read
# different files, and a listing that disagrees with the plugin it points at is
# refused by some directories and silently stale in others.
set -euo pipefail

cd "$(dirname "$0")/.."

if [[ $# -ne 1 ]]; then
  echo "Usage: $0 <major|minor|patch|x.y.z>" >&2
  exit 1
fi

files=(
  "plugins/zennotes/plugin.json"
  "plugins/zennotes/.claude-plugin/plugin.json"
  "plugins/zennotes/.cursor-plugin/plugin.json"
  "plugins/zennotes/.antigravity-plugin/plugin.json"
  "plugins/zennotes/gemini-extension.json"
  ".claude-plugin/marketplace.json"
)

current="$(sed -nE 's/^[[:space:]]*"version": "([0-9]+\.[0-9]+\.[0-9]+)".*/\1/p' "${files[0]}" | head -n 1)"
if [[ -z "$current" ]]; then
  echo "No version found in ${files[0]}" >&2
  exit 1
fi
IFS=. read -r major minor patch <<< "$current"

case "$1" in
  major) next="$((major + 1)).0.0" ;;
  minor) next="$major.$((minor + 1)).0" ;;
  patch) next="$major.$minor.$((patch + 1))" ;;
  *)
    if [[ "$1" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
      next="$1"
    else
      echo "Usage: $0 <major|minor|patch|x.y.z>" >&2
      exit 1
    fi
    ;;
esac

for file in "${files[@]}"; do
  # Only the first "version" in each file is the plugin's own.
  perl -0pi -e "s/\"version\": \"[0-9]+\\.[0-9]+\\.[0-9]+\"/\"version\": \"$next\"/" "$file"
done

echo "Version: $current -> $next"
