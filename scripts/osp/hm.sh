#!/bin/bash
# hm.sh <own system> <out dir>: new profiles of Windows, Linux and the own system on this Mac, side by side
set +e; set +m; OWN=$1; D=$2; mkdir -p "$D"; O=scripts/osp; T="${RUNNER_TEMP//\\//}"; export GOOGLE_API_KEY=no GOOGLE_DEFAULT_CLIENT_ID=no GOOGLE_DEFAULT_CLIENT_SECRET=no
for n in windows macos; do mkdir -p "$T/fp/$n"; unzip -q -o "$T/packs-served/aliasmode-fonts-$n-3.zip" -d "$T/fp/$n"; done
export WINFONTS="$T/fp/windows" MACFONTS="$T/fp/macos"; P=()
for o in windows linux macos; do OWN=$OWN bun $O/appargs.ts "$PWD" "$OURS" $o 701 0 2> "$D/$o.err" | tr -d '\r' > "$D/$o.flags"; echo --force-device-scale-factor=1 >> "$D/$o.flags"
  node $O/hm.mjs "$D/$o.json" "$OURS" "$D/$o.flags" $O/hyph.js 420 > "$D/$o.log" 2>&1 & P+=($!); done
wait "${P[@]}"; exit 0
