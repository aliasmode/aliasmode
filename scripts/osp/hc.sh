#!/bin/bash
# hc.sh <own system> <out dir>: why new foreign profiles on a Mac get no parts of Chrome
set +e; set +m; OWN=$1; D=$2; mkdir -p "$D"; O=scripts/osp; T="${RUNNER_TEMP//\\//}"; export GOOGLE_API_KEY=no GOOGLE_DEFAULT_CLIENT_ID=no GOOGLE_DEFAULT_CLIENT_SECRET=no
for n in windows macos; do mkdir -p "$T/fp/$n"; unzip -q -o "$T/packs-served/aliasmode-fonts-$n-3.zip" -d "$T/fp/$n"; done
export WINFONTS="$T/fp/windows" MACFONTS="$T/fp/macos"; P=()
for o in windows linux macos; do OWN=$OWN bun $O/appargs.ts "$PWD" "$OURS" $o 701 0 2> "$D/$o.err" | tr -d '\r' > "$D/$o.flags"; echo --force-device-scale-factor=1 >> "$D/$o.flags"; done
for o in windows linux macos; do node $O/hc.mjs "$D/$o.json" "$OURS" "$D/$o.flags" 260 --log-net-log="$T/$o.net.json" > "$D/$o.log" 2>&1 & P+=($!); done; wait "${P[@]}"
# the same claim with nothing else of the app's switches, and the newest public engine is not needed here
printf '%s\n' --fingerprint=701 --fingerprint-platform=windows > "$D/bare.flags"; printf '%s\n' --fingerprint=701 --fingerprint-platform=macos > "$D/baremac.flags"; P=()
for o in bare baremac; do node $O/hc.mjs "$D/$o.json" "$OURS" "$D/$o.flags" 190 > "$D/$o.log" 2>&1 & P+=($!); done; wait "${P[@]}"
for o in windows linux macos; do python3 - "$T/$o.net.json" "$D/$o.net" <<'P'
import json, re, sys
try: t = open(sys.argv[1]).read()
except Exception as e: open(sys.argv[2], "w").write(str(e)); sys.exit()
urls = re.findall(r'"url":"(https?://[^"?]{1,160})', t); from collections import Counter
open(sys.argv[2], "w").write("\n".join(f"{n} {u}" for u, n in Counter(urls).most_common(60)) + "\n" + "\n".join(re.findall(r'HTTP/1.1 \d\d\d[^"]{0,20}', t)[:40]))
P
done; exit 0
