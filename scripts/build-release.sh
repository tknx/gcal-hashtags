#!/usr/bin/env bash
# Builds the Chrome Web Store upload: dist/gcal-hashtags-<version>.zip
# Differences from the repo's dev layout:
#   - drops the dev-only background service worker (src/dev-reload.js) and its manifest entry
#   - ships only what the extension needs (no tests, docs or scripts)
set -euo pipefail
cd "$(dirname "$0")/.."
version=$(python3 -c 'import json;print(json.load(open("manifest.json"))["version"])')
stage=$(mktemp -d)
mkdir -p "$stage/src" "$stage/icons" dist
python3 - "$stage/manifest.json" <<'PY'
import json, sys
m = json.load(open('manifest.json'))
m.pop('background', None)
json.dump(m, open(sys.argv[1], 'w'), indent=2)
PY
cp src/tags.js src/content.js src/popup.html src/popup.js src/popup.css "$stage/src/"
cp icons/*.png "$stage/icons/"
out="dist/gcal-hashtags-$version.zip"
rm -f "$out"
(cd "$stage" && zip -qr - .) > "$out"
rm -rf "$stage"
echo "$out"
