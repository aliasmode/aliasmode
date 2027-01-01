#!/bin/bash
# setx.sh <own system> <out dir> <page,page…> "<c f>": the pages on the computer as it is (a1 a2), after the user changed his settings (b1 b2), and after a second change (c1 c2), on a throwaway runner
set +e; set +m; OWN=$1; D=$2; L=$3; EN=$4; mkdir -p "$D"; O=scripts/osp; T="${RUNNER_TEMP//\\//}"; export PROBELIMIT=60000 GOOGLE_API_KEY=no GOOGLE_DEFAULT_CLIENT_ID=no GOOGLE_DEFAULT_CLIENT_SECRET=no
native() { if [ "$RUNNER_OS" = Windows ]; then cygpath -w "$1"; else echo "$1"; fi; }
export PROBEDIR="$(native "$PWD/scripts/fflook")"
for n in windows macos; do mkdir -p "$T/fp/$n"; z="$T/packs-served/aliasmode-fonts-$n-3.zip"; if [ "$RUNNER_OS" = Windows ]; then 7z x -y "-o$(cygpath -w "$T/fp/$n")" "$(cygpath -w "$z")" > /dev/null; else unzip -q -o "$z" -d "$T/fp/$n"; fi; done
export WINFONTS="$(native "$T/fp/windows")" MACFONTS="$(native "$T/fp/macos")"
if [ "$RUNNER_OS" = Linux ]; then (Xvfb :99 -screen 0 1920x1080x24 -nolisten tcp > /dev/null 2>&1 &); sleep 2; export DISPLAY=:99 ALIASMODE_HOST_SCREEN=1920x1080 ALIASMODE_HOST_AVAIL=1920x1080; (openbox > /dev/null 2>&1 &); sleep 1; fi
if [ "$RUNNER_OS" != macOS ]; then h="$(dirname "${CHROME//\\//}")/hyphen-data"; o="$(dirname "${OURS//\\//}")"; [ -d "$h" ] && [ ! -d "$o/hyphen-data" ] && cp -r "$h" "$o/"; fi
ALL="$OWN $(for x in windows macos linux; do [ $x = $OWN ] || echo $x; done)"; [ $OWN != linux ] && ALL="$OWN $([ $OWN = windows ] && echo macos || echo windows)"
for o in $ALL; do s=0; [ $o = $OWN ] && [ "$RUNNER_OS" != macOS ] && s=1; OWN=$OWN bun $O/appargs.ts "$PWD" "$OURS" $o 701 $s 2> "$D/flags-$o.err" | tr -d '\r' > "$D/flags-$o.txt"; [ "$RUNNER_OS" = macOS ] && echo --force-device-scale-factor=1 >> "$D/flags-$o.txt"; done
K=(); [ "$RUNNER_OS" = macOS ] && K=(--use-mock-keychain); S=(--window-size=1366,768 --disable-field-trial-config); [ "$RUNNER_OS" = Linux ] && S+=(--disable-gpu)
c() { st=$1; who=$2; exe=$OURS; f="$D/flags-$who.txt"; m=(); [ $who = stock ] && { exe=$CHROME; f=-; m=("${S[@]}"); }
  node $O/wfp.mjs "$D/c-$who-$st.json" "$exe" "$f" "$L" --test-type "${K[@]}" "${m[@]}" > "$D/c-$who-$st.err" 2>&1; echo "c $who $st $(wc -c < "$D/c-$who-$st.json" 2>/dev/null) $(date +%T)"; }
n=$(echo ${L//,/ } | wc -w); export PROBES=$L LATE=$((n * 45000 + 90000)); i=0
f() { st=$1; who=$2; exe=$FFOURS; [ $who = stock ] && exe=$FFSTOCK; bun scripts/fflook/fflook.ts "$D/f-$who-$st.json" "$exe" $who > "$D/f-$who-$st.log" 2>&1; echo "f $who $st $(wc -c < "$D/f-$who-$st.json" 2>/dev/null) $(date +%T)"; }
b() { "$@" & i=$((i+1)); [ $((i % 2)) = 0 ] && wait; }
pass() { for k in 1 2; do for e in $EN; do for w in $ALL stock; do [ $w$k = stock2 ] && continue; b $e $1$k $w; done; done; done; wait; i=0; }
change() { case "$RUNNER_OS" in Windows) powershell -ExecutionPolicy Bypass -File scripts/setk/win.ps1 $1 "$(cygpath -w "$PWD/scripts/setk/mon.icc")" "$(cygpath -w "$T/Pacifico-Regular.ttf")";; macOS) bash scripts/setk/mac.sh $1 "$T/Pacifico-Regular.ttf";; *) . scripts/setk/lin.sh $1 "$T/Pacifico-Regular.ttf";; esac > "$D/change-$1.txt" 2>&1; tail -n 3 "$D/change-$1.txt" | cut -c1-160; }
pass a; change first; pass b; change second; pass c; exit 0
