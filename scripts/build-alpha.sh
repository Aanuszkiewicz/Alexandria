#!/usr/bin/env bash
# Build the friends-and-testers alpha: Alexandria.app with the library bundled inside,
# ad-hoc signed (no Apple developer account), packaged as a .dmg.
#
#   npm run build:alpha
#
# Needs data/dist/vital-en-v1.tar (see docs/development.md → "Package the built library").
# Output: dist-alpha/Alexandria_<version>_alpha_aarch64.dmg (+ .sha256)
set -euo pipefail
cd "$(dirname "$0")/.."

LIB=data/dist/vital-en-v1.tar
[ -f "$LIB" ] || { echo "Missing $LIB: package the library first (docs/development.md)."; exit 1; }

npm run tauri build -- --bundles app --config src-tauri/tauri.bundle-library.conf.json

APP=src-tauri/target/release/bundle/macos/Alexandria.app
echo "Verifying signature..."
codesign --verify --deep --strict --verbose=1 "$APP"
[ -f "$APP/Contents/Resources/library/vital-en-v1.tar" ] || { echo "Library missing from the app bundle"; exit 1; }
# The engine must load its dylibs. Under hardened runtime, library validation rejects ad-hoc
# signed dylibs ("different Team IDs"), which breaks chat for every tester.
"$APP/Contents/MacOS/llama-server" --version >/dev/null 2>&1 \
    || { echo "Bundled llama-server won't start:"; "$APP/Contents/MacOS/llama-server" --version 2>&1 | tail -3; exit 1; }

VERSION=$(node -p "require('./src-tauri/tauri.conf.json').version")
OUT_DIR=dist-alpha
OUT="$OUT_DIR/Alexandria_${VERSION}_alpha_aarch64.dmg"
mkdir -p "$OUT_DIR"
STAGE=$(mktemp -d)
trap 'rm -rf "$STAGE"' EXIT
cp -R "$APP" "$STAGE/"
ln -s /Applications "$STAGE/Applications"
cp TESTERS.md "$STAGE/Read me first.md"

echo "Creating $OUT..."
hdiutil create -volname "Alexandria" -srcfolder "$STAGE" -ov -format UDZO "$OUT" >/dev/null
(cd "$OUT_DIR" && shasum -a 256 "$(basename "$OUT")" | tee "$(basename "$OUT").sha256")
ls -lh "$OUT"
