#!/usr/bin/env bash
# Remove Alexandria from this Mac.
#
#   ./uninstall.sh          remove the app, library and models; ask about your notes
#   ./uninstall.sh --yes    the same without asking, keeping your notes
#   ./uninstall.sh --all    also delete your notes, chats, documents and settings (asks first;
#                           add --yes to skip that)
set -euo pipefail

YES=0; ALL=0
for a in "$@"; do case "$a" in --yes) YES=1 ;; --all) ALL=1 ;; *) echo "Unknown option: $a" >&2; exit 2 ;; esac; done

ID=com.alexandria.app
APP="${ALEXANDRIA_APP_DIR:-/Applications}/Alexandria.app"
LIBRARY="${HOME:?}/Library"
DATA="$LIBRARY/Application Support/$ID"

say()  { printf '\n\033[1m%s\033[0m\n' "$*"; }
fail() { printf '\n\033[31m%s\033[0m\n' "$*" >&2; exit 1; }
ask()  { [ "$YES" = 1 ] && return 0; [ -t 0 ] || return 1; read -r -p "$1 [y/N] " r; [[ "$r" =~ ^[Yy] ]]; }
there() { [ -e "$1" ] || [ -L "$1" ]; }
size() { du -sh "$1" 2>/dev/null | cut -f1 | tr -d ' '; }

# Things the app can download again, by name: anything else in the data folder is left alone.
REMOVE=()
if there "$APP"; then
    found=$(defaults read "$APP/Contents/Info" CFBundleIdentifier 2>/dev/null || true)
    [ "$found" = "$ID" ] || fail "$APP isn't this Alexandria, so nothing was removed."
    REMOVE+=("$APP")
fi
for name in models encoders libraries downloads logs llama-server.log \
            corpus.lance tantivy_index titles.sqlite corpus_manifest.json library.json attribution.tsv LICENSE README.md; do
    if there "$DATA/$name"; then REMOVE+=("$DATA/$name"); fi
done
if there "$LIBRARY/Caches/$ID"; then REMOVE+=("$LIBRARY/Caches/$ID"); fi

# Yours: notes, chats and added documents (with their backups), then settings and unsent text.
MINE=()
for f in "$DATA"/app_state.* "$LIBRARY/WebKit/$ID" "$LIBRARY/Preferences/$ID.plist"; do
    if there "$f"; then MINE+=("$f"); fi
done

if [ ${#REMOVE[@]} -eq 0 ] && { [ ${#MINE[@]} -eq 0 ] || { [ "$YES" = 1 ] && [ "$ALL" = 0 ]; }; }; then
    echo "There's nothing to remove."
    exit 0
fi
if pgrep -x Alexandria >/dev/null; then fail "Quit Alexandria, then run ./uninstall.sh again."; fi

if [ ${#REMOVE[@]} -gt 0 ]; then
    say "This removes:"
    for f in "${REMOVE[@]}"; do printf '  %6s  %s\n' "$(size "$f")" "$f"; done
    ask "Remove these?" || { echo "Nothing was removed."; exit 0; }
    rm -rf "${REMOVE[@]}"
fi

if [ ${#MINE[@]} -gt 0 ]; then
    if [ "$ALL" = 1 ] || [ "$YES" = 0 ]; then
        if ask "Also delete your notes, chats, added documents and settings? This can't be undone."; then
            rm -rf "${MINE[@]}"
            defaults delete "$ID" >/dev/null 2>&1 || true
            MINE=()
        fi
    fi
fi
rmdir "$DATA" 2>/dev/null || true # only if nothing is left in it

if [ ${#MINE[@]} -gt 0 ]; then
    say "Done. Your notes, chats and settings are kept."
    echo "They're in $DATA, and are used again if you reinstall."
else
    say "Alexandria is uninstalled."
fi
echo "Node.js, Rust and Protocol Buffers were left in place, as other software may use them."
echo "You can delete the folder you cloned Alexandria into."
