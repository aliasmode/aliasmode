#!/bin/bash
# sbx.sh <out dir> <page,page…>: the same pages without the sandbox (twice) and with it, in Chromium; in Firefox with and without user namespaces
set +e; set +m; D=$1; L=$2; mkdir -p "$D"; O=scripts/osp; export PROBEDIR="$PWD/scripts/fflook" PROBELIMIT=60000 GOOGLE_API_KEY=no GOOGLE_DEFAULT_CLIENT_ID=no GOOGLE_DEFAULT_CLIENT_SECRET=no ALIASMODE_HOST_SCREEN=1920x1080 ALIASMODE_HOST_AVAIL=1920x1080
T=/tmp/b; for n in windows macos; do mkdir -p $T/fp/$n; unzip -q -o $PACKS/aliasmode-fonts-$n-3.zip -d $T/fp/$n; done; export WINFONTS=$T/fp/windows MACFONTS=$T/fp/macos
h="$(dirname "$CHROME")/hyphen-data"; [ -d "$h" ] && cp -rn "$h" "$(dirname "$OURS")/"
(Xvfb :99 -screen 0 1920x1080x24 -nolisten tcp > /dev/null 2>&1 &); sleep 2; export DISPLAY=:99; (openbox > /dev/null 2>&1 &); sleep 1
cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns > "$D/state.txt"
for o in linux windows macos; do s=0; [ $o = linux ] && s=1; OWN=linux bun $O/appargs.ts "$PWD" "$OURS" $o 701 $s 2> "$D/flags-$o.err" > "$D/flags-$o.txt"; done
c() { name=$1; sb=$2; who=$3; exe=$OURS; f="$D/flags-$who.txt"; m=(); [ $who = stock ] && { exe=$CHROME; f=-; m=(--window-size=1366,768 --disable-field-trial-config --force-device-scale-factor=1 --disable-gpu); }
  SANDBOX=$sb node $O/wfp.mjs "$D/c-$who-$name.json" "$exe" "$f" "$L" --test-type "${m[@]}" > "$D/c-$who-$name.err" 2>&1; echo "c $who $name $(stat -c %s "$D/c-$who-$name.json" 2>/dev/null)"; }
n=$(echo ${L//,/ } | wc -w); export PROBES=$L LATE=$((n * 45000 + 90000))
f() { name=$1; who=$2; exe=$FFOURS; [ $who = stock ] && exe=$FFSTOCK; bun scripts/fflook/fflook.ts "$D/f-$who-$name.json" "$exe" $who > "$D/f-$who-$name.log" 2>&1; echo "f $who $name $(stat -c %s "$D/f-$who-$name.json" 2>/dev/null)"; }
i=0; b() { "$@" & i=$((i+1)); [ $((i % 2)) = 0 ] && wait; }
for w in linux windows macos; do b c n1 "" $w; b c n2 "" $w; done; b c n1 "" stock; for w in linux windows macos; do b f n1 $w; done; for w in linux windows macos; do b f n2 $w; done; wait
sudo sysctl -q -w kernel.apparmor_restrict_unprivileged_userns=0; cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns >> "$D/state.txt"; i=0
for w in linux windows macos stock; do b c s1 1 $w; done; for w in linux windows macos; do b c s2 1 $w; done; for w in linux windows macos; do b f s1 $w; done; for w in linux windows macos; do b f s2 $w; done; wait
(d=$(mktemp -d); "$OURS" --user-data-dir=$d --no-first-run --fingerprint=701 --fingerprint-platform=linux "data:text/html,x" > /dev/null 2>&1 & sleep 6; for p in $(pgrep -f -- "--type=renderer"); do echo "renderer seccomp $(grep -E '^Seccomp:' /proc/$p/status | tr -s '\t' ' ') ns $(readlink /proc/$p/ns/user) own $(readlink /proc/self/ns/user)"; done; pkill -f -- "$d") > "$D/proof.txt" 2>&1; ls "$D" | wc -l
