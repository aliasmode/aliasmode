#!/bin/bash
# out.sh <own system> <out dir>: does any function of a page make the system ask for the page's address past the proxy
set +e; set +m; OWN=$1; D=$2; mkdir -p "$D"; O=scripts/osp; T="${RUNNER_TEMP//\\//}"; export GOOGLE_API_KEY=no GOOGLE_DEFAULT_CLIENT_ID=no GOOGLE_DEFAULT_CLIENT_SECRET=no
for n in windows macos; do mkdir -p "$T/fp/$n"; if [ "$OWN" = windows ]; then 7z x -y "-o$T/fp/$n" "$T/packs-served/aliasmode-fonts-$n-3.zip" > /dev/null; else unzip -q -o "$T/packs-served/aliasmode-fonts-$n-3.zip" -d "$T/fp/$n"; fi; done
export WINFONTS="$T/fp/windows" MACFONTS="$T/fp/macos"; X=macos; [ "$OWN" = macos ] && X=windows
for o in $OWN $X; do OWN=$OWN bun $O/appargs.ts "$PWD" "$OURS" $o 701 0 2> "$D/$o.err" | tr -d '\r' > "$D/$o.flags"; echo --force-device-scale-factor=1 >> "$D/$o.flags"; done
# Every test name leads to this computer itself, where catch.mjs notes who asks.
NAMES=$(node -e 'const t = require("fs").readFileSync(process.argv[1], "utf8") + require("fs").readFileSync(process.argv[2], "utf8"); const s = new Set([...t.matchAll(/\b[HS]\("([a-z0-9-]+)"/g)].map((m) => m[1]).concat([...t.matchAll(/([a-z0-9-]+)\.example\.com/g)].map((m) => m[1]), ["dns-prefetch","preconnect","prefetch","preload","modulepreload","icon","apple-touch-icon","prerender","next","alternate","search","pingback"].map((r) => "hint-" + r), ["exe","dmg","zip","html","pdf","docm","url","webloc"].map((r) => "file-" + r), ["clip2-link","clip2-img","example"])); console.log([...s].map((n) => "127.0.0.1 " + n + ".example.com").join("\n"))' $O/acts.js $O/serve.mjs)
openssl req -x509 -newkey rsa:2048 -nodes -days 2 -keyout "$T/k.pem" -out "$T/c.pem" -subj "//CN=example.com" > /dev/null 2>&1; [ -s "$T/c.pem" ] || openssl req -x509 -newkey rsa:2048 -nodes -days 2 -keyout "$T/k.pem" -out "$T/c.pem" -subj "/CN=example.com" > /dev/null 2>&1
if [ "$OWN" = windows ]; then
  echo "$NAMES" | sed 's/$/\r/' >> /c/Windows/System32/drivers/etc/hosts; ipconfig //flushdns > /dev/null; node $O/catch.mjs "$D/caught.txt" "$T/k.pem" "$T/c.pem" > "$D/catch.log" 2>&1 & CATCH=$!
  REAL="C:/Program Files/Google/Chrome/Application/chrome.exe"; MSYS_NO_PATHCONV=1 wevtutil sl Microsoft-Windows-DNS-Client/Operational /e:true; S=$(powershell -Command "(Get-Date).ToString('o')" | tr -d '\r')
  printf '"Microsoft-Windows-Kernel-Network" 0x30 0x4\r\n"Microsoft-Windows-Kernel-Process" 0x10 0x4\r\n' > "$T/prov.txt"; MSYS_NO_PATHCONV=1 logman start own -pf "$(cygpath -w "$T/prov.txt")" -o "$(cygpath -w "$T/net.etl")" -ets -nb 64 256 -bs 256 -max 900 > "$D/logman.txt" 2>&1
  export SHOT="powershell -ExecutionPolicy Bypass -File $(cygpath -w "$PWD/$O/shot.ps1")"
else
  echo "$NAMES" | sudo tee -a /etc/hosts > /dev/null; sudo dscacheutil -flushcache; sudo killall -HUP mDNSResponder; N=$(command -v node); (sudo "$N" $O/catch.mjs "$D/caught.txt" "$T/k.pem" "$T/c.pem" > "$D/catch.log" 2>&1 &)
  REAL="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"; (sudo tcpdump -i pktap,all -k NP -n -l 'not host 127.0.0.1 and not host ::1 and (udp or (tcp[tcpflags] & 2 != 0) or ip6)' > "$T/net.txt" 2> "$D/tcpdump.err" &)
  export SHOT="screencapture -x"
fi
sleep 3; say() { echo "$1 $(date -u +%H:%M:%S)" >> "$D/times.txt"; }
say c-own; node $O/outc.mjs "$D/c-own.json" "$OURS" "$D/$OWN.flags" > "$D/c-own.log" 2>&1
say c-stock; node $O/outc.mjs "$D/c-stock.json" "$REAL" - > "$D/c-stock.log" 2>&1
say f-own; bun $O/outf.ts "$D/f-own.json" "$FFOURS" $OWN:701 > "$D/f-own.log" 2>&1
say c-x; node $O/outc.mjs "$D/c-x.json" "$OURS" "$D/$X.flags" > "$D/c-x.log" 2>&1
say f-x; bun $O/outf.ts "$D/f-x.json" "$FFOURS" $X:701 > "$D/f-x.log" 2>&1
say end; sleep 5
if [ "$OWN" = windows ]; then
  logman stop own -ets > /dev/null; powershell -ExecutionPolicy Bypass -File $O/net.ps1 "$(cygpath -w "$T/net.etl")" "$S" "$(cygpath -w "$D/net.json")" > "$D/net.log" 2>&1; kill $CATCH
else sudo pkill tcpdump; sleep 2; head -c 6000000 "$T/net.txt" > "$D/net.txt"; sudo chown -R "$(id -un)" "$D"; fi
ls -la "$D" | cut -c20-; exit 0
