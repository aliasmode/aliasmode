#!/bin/bash
# hid.sh <own system> <out dir>: hidden browsers whose pages use every function that reaches the system's windows
set +e; set +m; OWN=$1; D=$2; mkdir -p "$D"; O=scripts/osp; T="${RUNNER_TEMP//\\//}"; export GOOGLE_API_KEY=no GOOGLE_DEFAULT_CLIENT_ID=no GOOGLE_DEFAULT_CLIENT_SECRET=no LIMIT=420 PYTHONUTF8=1 PYTHONIOENCODING=utf-8
native() { if [ "$RUNNER_OS" = Windows ]; then cygpath -w "$1"; else echo "$1"; fi; }
for n in windows macos; do mkdir -p "$T/fp/$n"; z="$T/packs-served/aliasmode-fonts-$n-3.zip"; if [ "$RUNNER_OS" = Windows ]; then 7z x -y "-o$(cygpath -w "$T/fp/$n")" "$(cygpath -w "$z")" > /dev/null; else unzip -q -o "$z" -d "$T/fp/$n"; fi; done
export WINFONTS="$(native "$T/fp/windows")" MACFONTS="$(native "$T/fp/macos")"; X=macos; [ "$OWN" = macos ] && X=windows
for o in $OWN $X; do OWN=$OWN bun $O/appargs.ts "$PWD" "$OURS" $o 701 0 2> "$D/$o.err" | tr -d '\r' > "$D/$o.flags"; done
H="$(native "$PWD/$O/hid.py")"; export PYTHONPATH="$(native "$T/fx/python/src")" CAMOUFOX_EXECUTABLE_PATH="$FFOURS"
r() { n=$1; shift; python "$H" "$1" "$2" "$(native "$D/$n.json")" "$3" 4 ${4:+"$(native "$4")"} > "$D/$n.txt" 2> "$D/$n.steps"; tail -n 3 "$D/$n.txt"; }
[ "$RUNNER_OS" = Windows ] && export SKIP="$SKIPF"; r f-$OWN f "$FFOURS" $OWN; r f-$X f "$FFOURS" $X; export SKIP=; r c-stock c "$CHROME" stock; r c-$OWN c "$OURS" $OWN "$D/$OWN.flags"; r c-$X c "$OURS" $X "$D/$X.flags"; exit 0
