#!/usr/bin/env bash
# Build Alexandria on this Mac and install it.
#
#   git clone https://github.com/Aanuszkiewicz/Alexandria.git && cd Alexandria && ./install.sh
#
# Asks before installing any missing build tool. An app built here opens without a security
# warning, because macOS only blocks unsigned apps that were downloaded.
#   --yes       don't ask (install missing tools, replace an existing copy)
#   --no-open   don't open the app afterwards
set -euo pipefail
cd "$(dirname "$0")"

YES=0; OPEN=1
for a in "$@"; do case "$a" in --yes) YES=1 ;; --no-open) OPEN=0 ;; *) echo "Unknown option: $a" >&2; exit 2 ;; esac; done
APP_DIR="${ALEXANDRIA_APP_DIR:-/Applications}"

say()  { printf '\n\033[1m%s\033[0m\n' "$*"; }
fail() { printf '\n\033[31m%s\033[0m\n' "$*" >&2; exit 1; }
ask()  { [ "$YES" = 1 ] && return 0; [ -t 0 ] || return 1; read -r -p "$1 [y/N] " r; [[ "$r" =~ ^[Yy] ]]; }
have() { command -v "$1" >/dev/null 2>&1; }
at_least() { [ "$(printf '%s\n%s\n' "$2" "$1" | sort -V | head -1)" = "$2" ]; }   # at_least HAVE WANT

say "1/4  Checking this Mac"
[ "$(uname -s)" = Darwin ] && [ "$(uname -m)" = arm64 ] || fail "Alexandria needs a Mac with Apple Silicon (M1 or later)."
at_least "$(sw_vers -productVersion)" 13.3 || fail "Alexandria needs macOS 13.3 or later."
FREE_GB=$(df -g . | awk 'NR==2 {print $4}')
[ "$FREE_GB" -ge 25 ] || fail "Building needs about 25 GB of free disk space; this Mac has $FREE_GB GB."

if ! xcode-select -p >/dev/null 2>&1; then
    xcode-select --install 2>/dev/null || true
    fail "Finish installing Apple's command line tools in the window that opened, then run ./install.sh again."
fi
[ -x "$HOME/.cargo/bin/cargo" ] && export PATH="$PATH:$HOME/.cargo/bin"

BREW=()
{ have node && have npm && at_least "$(node -p process.versions.node)" 20; } || BREW+=(node)
{ have protoc && protoc --version >/dev/null 2>&1; } || BREW+=(protobuf)
if [ ${#BREW[@]} -gt 0 ]; then
    have brew || fail "Missing: ${BREW[*]}. Install Homebrew from https://brew.sh, then run ./install.sh again."
    ask "Install ${BREW[*]} with Homebrew?" || fail "Alexandria can't be built without: ${BREW[*]}."
    brew install "${BREW[@]}"
fi
if ! have cargo; then
    ask "Install Rust from rustup.rs (Rust's official installer)?" || fail "Alexandria can't be built without Rust."
    curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal --no-modify-path
    export PATH="$PATH:$HOME/.cargo/bin"
fi

say "2/4  Getting the model engine"
bash scripts/fetch-engine.sh

say "3/4  Building (the first build can take 10 to 20 minutes)"
npm ci --no-audit --no-fund
npm run tauri build -- --bundles app --config '{"bundle":{"macOS":{"signingIdentity":"-","hardenedRuntime":false}}}' -- --locked
APP="${CARGO_TARGET_DIR:-src-tauri/target}/release/bundle/macos/Alexandria.app"
codesign --verify --deep --strict "$APP" || fail "The built app didn't pass its signature check."
"$APP/Contents/MacOS/llama-server" --version >/dev/null 2>&1 || fail "The model engine inside the built app doesn't start."

say "4/4  Installing"
DEST="$APP_DIR/Alexandria.app"
if [ -e "$DEST" ]; then
    ask "Replace the copy in $APP_DIR? Your notes and models are kept." || { echo "Left as it was. The new build is at $APP"; exit 0; }
    if pgrep -f "$DEST/Contents/MacOS/Alexandria" >/dev/null; then fail "Quit Alexandria, then run ./install.sh again."; fi
fi
mkdir -p "$APP_DIR"
rm -rf "$DEST.new" # left by an interrupted install
ditto "$APP" "$DEST.new"
rm -rf "$DEST"
mv "$DEST.new" "$DEST"
say "Alexandria is installed in $APP_DIR. Own your library."
echo "On first launch it offers to download a library and a model that suits this Mac."
[ "$OPEN" = 1 ] && open "$DEST" || true
