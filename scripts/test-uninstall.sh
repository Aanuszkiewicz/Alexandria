#!/usr/bin/env bash
# Runs uninstall.sh against a made-up home folder, with stand-ins for `defaults` and `pgrep`.
#   bash scripts/test-uninstall.sh
# shellcheck disable=SC2034,SC2016,SC2064 # used inside eval
cd "$(dirname "$0")/.." || exit 1
set -u; U="$PWD/uninstall.sh"; T=$(mktemp -d); mkdir $T/bin; bad=0
printf '#!/bin/bash\n[ "$1" = read ] && { cat "$(dirname "$2")/id"; exit; }\necho "$*" >> "%s/defaults.log"\n' $T > $T/bin/defaults
printf '#!/bin/bash\n[ -e "%s/running" ]\n' $T > $T/bin/pgrep; chmod +x $T/bin/*
H="$T/home dir"; A="$T/apps"; D="$H/Library/Application Support/com.alexandria.app"
setup() { rm -rf "$H" "$A" $T/running; mkdir -p "$A/Alexandria.app/Contents" "$D"/{models,encoders,libraries/x,logs,downloads} "$H"/Library/{WebKit,Caches}/com.alexandria.app "$H/Library/Preferences" "$H/outside"; echo com.alexandria.app > "$A/Alexandria.app/Contents/id"; touch "$D"/app_state.sqlite{,-wal,-shm} "$D/app_state.v1.bak.sqlite" "$D/mystery.txt" "$H/outside/keep" "$H/Library/Preferences/com.alexandria.app.plist"; ln -s "$H/outside" "$D/tantivy_index"; }
run() { HOME="$H" ALEXANDRIA_APP_DIR="$A" PATH="$T/bin:$PATH" /bin/bash $U "$@" > $T/out 2>&1; }
tty() { printf "$1" > $T/in; HOME="$H" ALEXANDRIA_APP_DIR="$A" PATH="$T/bin:$PATH" /usr/bin/expect -c "set timeout 10; spawn /bin/bash $U; foreach a [split \"$1\" {}] { expect -re {\[y/N\]}; send \"\$a\r\" }; expect eof" > $T/out 2>&1; }
ok() { if eval "$2"; then echo "ok   $1"; else echo "FAIL $1"; bad=1; cat $T/out; fi; }
gone='[ ! -e "$A/Alexandria.app" ] && [ ! -e "$D/models" ] && [ ! -L "$D/tantivy_index" ] && [ -e "$H/outside/keep" ]'
notes='[ -e "$D/app_state.sqlite" ] && [ -e "$D/app_state.v1.bak.sqlite" ] && [ -e "$H/Library/WebKit/com.alexandria.app" ]'
nonotes='[ ! -e "$D/app_state.sqlite" ] && [ ! -e "$D/app_state.v1.bak.sqlite" ] && [ ! -e "$H/Library/WebKit/com.alexandria.app" ]'
all='[ -e "$A/Alexandria.app" ] && [ -e "$D/models" ]'
setup; run --yes;       ok "--yes removes the app, keeps notes" "$gone && $notes"
run --yes;              ok "second run: nothing to remove" "grep -q 'nothing to remove' $T/out && $notes"
setup; run --yes --all; ok "--all removes notes, not unknown files" "$gone && $nonotes && [ -e \"$D/mystery.txt\" ]"
setup; rm "$D/mystery.txt"; run --yes --all; ok "empty data folder goes too" "[ ! -e \"$D\" ]"
setup; run </dev/null;  ok "no terminal, no --yes: nothing removed" "$all && $notes"
setup; touch $T/running; run --yes --all; ok "refuses while running" "$all && $notes && grep -q Quit $T/out"
setup; echo other.app > "$A/Alexandria.app/Contents/id"; run --yes; ok "refuses someone else's app" "$all"
setup; tty n;           ok "answer n: nothing removed" "$all && $notes"
setup; tty yn;          ok "answer y, n: notes kept" "$gone && $notes"
setup; tty yy;          ok "answer y, y: notes gone" "$gone && $nonotes"
rm -rf "$H" "$A"; mkdir -p "$H"; run --yes --all; ok "never installed" "grep -q 'nothing to remove' $T/out"
setup; run --bogus;     ok "unknown option" "$all && grep -q Unknown $T/out"
rm -rf $T; exit $bad
