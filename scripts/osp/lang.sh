#!/bin/bash
# lang.sh <own system> <out dir>: normal Chrome in 36 languages (the computer itself is switched) and our profiles that only claim them, on a throwaway runner
set +e; set +m; OWN=$1; D=$2; mkdir -p "$D"; T="${RUNNER_TEMP//\\//}"; O=scripts/osp; L=$(tr -d '\r\n' < $O/langs.txt)
native() { if [ "$RUNNER_OS" = Windows ]; then cygpath -w "$1"; else echo "$1"; fi; }
for n in windows macos; do mkdir -p "$T/fp/$n"; z="$T/packs-served/aliasmode-fonts-$n-3.zip"; if [ "$RUNNER_OS" = Windows ]; then 7z x -y "-o$(cygpath -w "$T/fp/$n")" "$(cygpath -w "$z")" > /dev/null; else unzip -q -o "$z" -d "$T/fp/$n"; fi; done
export WINFONTS="$(native "$T/fp/windows")" MACFONTS="$(native "$T/fp/macos")"
[ "$RUNNER_OS" = macOS ] && sudo systemsetup -settimezone America/Chicago > /dev/null 2>&1
for o in $OWN $(for x in windows macos linux; do [ $x = $OWN ] || echo $x; done); do s=0; [ $o = $OWN ] && [ "$RUNNER_OS" != macOS ] && s=1
  OWN=$OWN bun $O/appargs.ts "$PWD" "$OURS" $o 701 $s 2> "$D/flags-$o.err" | tr -d '\r' > "$D/flags-$o.txt"; [ "$RUNNER_OS" = macOS ] && echo --force-device-scale-factor=1 >> "$D/flags-$o.txt"
  PAR=2 node $O/lang.mjs "$D/ours-$o.json" ours "$OURS" "$D/flags-$o.txt" "$L"; done
node $O/lang.mjs "$D/stock.json" stock "$CHROME" - "$L"
exit 0
