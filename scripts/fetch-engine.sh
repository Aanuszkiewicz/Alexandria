#!/usr/bin/env bash
# Download the llama.cpp model server Alexandria runs, check it against its published checksum,
# and put it where the dev build (data/bin) and the app bundle (src-tauri/binaries) look for it.
# To move to a newer engine, change BUILD and SHA256 together (both are on the release page).
set -euo pipefail
cd "$(dirname "$0")/.."

BUILD=b12211
SHA256=4da4edb437358d31d55938ad849d262ca31b0e0ffb35e9caedb727a0cd5a8f0f
URL="https://github.com/ggml-org/llama.cpp/releases/download/$BUILD/llama-$BUILD-bin-macos-arm64.tar.gz"
# `--check` reports whether the pinned engine is already in place, changing nothing.
STAMP="$BUILD $SHA256"
BUNDLE_DIR="${ENGINE_BUNDLE_DIR:-src-tauri/binaries}"
DEV_DIR="${ENGINE_DEV_DIR:-data/bin}"

if [ "$(cat "$BUNDLE_DIR/.engine" 2>/dev/null)" = "$STAMP" ] && [ "$(cat "$DEV_DIR/.engine" 2>/dev/null)" = "$STAMP" ]; then
    echo "Model engine $BUILD is already in place."
    exit 0
fi
[ "${1:-}" = "--check" ] && { echo "Model engine $BUILD is not in place."; exit 1; }

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
echo "Downloading the model engine (llama.cpp $BUILD, 17 MB)..."
curl -fL --retry 3 --progress-bar -o "$TMP/engine.tar.gz" "$URL"
echo "$SHA256  $TMP/engine.tar.gz" | shasum -a 256 -c - >/dev/null \
    || { echo "The download doesn't match its checksum; nothing was installed." >&2; exit 1; }
mkdir "$TMP/x"
tar -xzf "$TMP/engine.tar.gz" -C "$TMP/x"
SERVER=$(find "$TMP/x" -name llama-server -type f | head -1)
[ -n "$SERVER" ] || { echo "llama-server is missing from the archive." >&2; exit 1; }
SRC=$(dirname "$SERVER")

mkdir -p "$BUNDLE_DIR" "$DEV_DIR"
rm -f "$BUNDLE_DIR/.engine" "$DEV_DIR/.engine"
# -L: the libraries are symlinked to versioned names; bundling needs real files.
cp -fL "$SRC"/*.dylib "$BUNDLE_DIR/"
cp -fL "$SERVER" "$BUNDLE_DIR/llama-server-aarch64-apple-darwin"
cp -fL "$SRC"/*.dylib "$SERVER" "$DEV_DIR/"
"$DEV_DIR/llama-server" --version >/dev/null 2>&1 || { echo "The model engine doesn't start on this Mac (macOS 13.3 or later is needed)." >&2; exit 1; }
echo "$STAMP" > "$BUNDLE_DIR/.engine"
echo "$STAMP" > "$DEV_DIR/.engine"
echo "Model engine ready."
