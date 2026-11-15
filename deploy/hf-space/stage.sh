#!/usr/bin/env bash
# Copies what the Hugging Face Space needs into a checkout of the Space repo. Does not commit or push.
# Usage: deploy/hf-space/stage.sh <path to Space checkout>
set -euo pipefail

space=${1:?usage: stage.sh <path to Space checkout>}
repo=$(cd "$(dirname "$0")/../.." && pwd)
backend=$repo/backend

[ -d "$space" ] || { echo "not a directory: $space" >&2; exit 1; }
# This replaces files in the target, so only accept a Docker Space checkout (HF creates its README with this front matter).
if [ ! -e "$space/.git" ] || ! grep -qx 'sdk: docker' "$space/README.md" 2>/dev/null; then
    echo "not a Docker Space checkout (needs .git and README.md with 'sdk: docker'): $space" >&2
    exit 1
fi
rm -rf "$space/app" "$space/lighthouse"
mkdir -p "$space/lighthouse"
cp "$repo/deploy/hf-space/README.md" "$space/README.md"
cp "$backend/Dockerfile" "$backend/.dockerignore" "$backend/pyproject.toml" "$backend/uv.lock" "$space/"
cp "$backend/lighthouse/package.json" "$backend/lighthouse/package-lock.json" "$space/lighthouse/"
cp -r "$backend/app" "$space/app"
find "$space/app" -name __pycache__ -type d -prune -exec rm -rf {} +
echo "staged into $space"
