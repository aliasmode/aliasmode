#!/bin/bash
# frx.sh <own system> <out dir>: the pages of scripts/osp/fr in the top page, a frame of the same site, a frame of another site and a sandboxed one; normal Chrome twice, our own profile and a foreign one
export PAGE=70000; set +e; set +m; OWN=$1; D=$2; mkdir -p "$D"; O=scripts/osp; T="${RUNNER_TEMP//\\//}"; export GOOGLE_API_KEY=no GOOGLE_DEFAULT_CLIENT_ID=no GOOGLE_DEFAULT_CLIENT_SECRET=no
native() { if [ "$RUNNER_OS" = Windows ]; then cygpath -w "$1"; else echo "$1"; fi; }
for n in windows macos; do mkdir -p "$T/fp/$n"; z="$T/packs-served/aliasmode-fonts-$n-3.zip"; if [ "$RUNNER_OS" = Windows ]; then 7z x -y "-o$(cygpath -w "$T/fp/$n")" "$(cygpath -w "$z")" > /dev/null; else unzip -q -o "$z" -d "$T/fp/$n"; fi; done
export WINFONTS="$(native "$T/fp/windows")" MACFONTS="$(native "$T/fp/macos")"
fl() { OWN=$OWN bun $O/appargs.ts "$PWD" "$OURS" $1 $2 $3 2> "$D/$4.err" | tr -d '\r' > "$D/$4.flags"; [ "$RUNNER_OS" = macOS ] && echo --force-device-scale-factor=1 >> "$D/$4.flags"; }
s=1; [ "$RUNNER_OS" = macOS ] && s=0; other=macos; [ $OWN = macos ] && other=windows; fl $OWN 701 $s own; fl $other 701 0 foreign
export LIMIT=100000
for o in cross top sand same; do for n in asy walk; do [ $n$o = walksand ] && continue; export ONLY=$o; p=$O/fr/$n.js
  node $O/frame.mjs "$D/stock1-$n-$o.json" "$CHROME" - "$p" --window-size=1600,900 --disable-field-trial-config; node $O/frame.mjs "$D/own-$n-$o.json" "$OURS" "$D/own.flags" "$p"
  node $O/frame.mjs "$D/foreign-$n-$o.json" "$OURS" "$D/foreign.flags" "$p"; node $O/frame.mjs "$D/stock2-$n-$o.json" "$CHROME" - "$p" --window-size=1600,900 --disable-field-trial-config; done; done; exit 0
