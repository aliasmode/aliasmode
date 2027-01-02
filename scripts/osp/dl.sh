#!/bin/bash
# dl.sh <own system> <out dir>: do the downloads of Chrome's own parts take the profile's proxy, and do all browsers of a computer get them
set +e; set +m; OWN=$1; D=$2; mkdir -p "$D"; O=scripts/osp; T="${RUNNER_TEMP//\\//}"; export GOOGLE_API_KEY=no GOOGLE_DEFAULT_CLIENT_ID=no GOOGLE_DEFAULT_CLIENT_SECRET=no
OFF=--component-updater=disable-background-downloads
for n in windows macos; do mkdir -p "$T/fp/$n"; if [ "$OWN" = windows ]; then 7z x -y "-o$T/fp/$n" "$T/packs-served/aliasmode-fonts-$n-3.zip" > /dev/null; else unzip -q -o "$T/packs-served/aliasmode-fonts-$n-3.zip" -d "$T/fp/$n"; fi; done
export WINFONTS="$T/fp/windows" MACFONTS="$T/fp/macos"
for o in windows linux macos; do OWN=$OWN bun $O/appargs.ts "$PWD" "$OURS" $o 701 0 2> "$D/$o.err" | tr -d '\r' > "$D/$o.flags"; echo --force-device-scale-factor=1 >> "$D/$o.flags"; done
# stage <name>|<program>|<flags file>|<more> …: all of them side by side
stage() { local P=() x n e f m; for x in "$@"; do IFS='|' read -r n e f m <<< "$x"; node $O/dl.mjs "$D/$n.json" "$e" "$f" 210 $m > "$D/$n.log" 2>&1 & P+=($!); done; wait "${P[@]}"; }
if [ "$OWN" = windows ]; then
  REAL="C:/Program Files/Google/Chrome/Application/chrome.exe"; MSYS_NO_PATHCONV=1 wevtutil sl Microsoft-Windows-DNS-Client/Operational /e:true; S=$(powershell -Command "(Get-Date).ToString('o')" | tr -d '\r')
  stage "plain|$OURS|$D/windows.flags" "off|$OURS|$D/windows.flags|$OFF" "chrome|$REAL|-"
  powershell -ExecutionPolicy Bypass -File $O/past.ps1 "$(cygpath -w "$D/system.json")" "$S" > "$D/system.log" 2>&1
else
  REAL="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
  (sudo tcpdump -i pktap,all -k NP -n -l 'not host 127.0.0.1 and not host ::1 and (udp or (tcp[tcpflags] & 2 != 0) or ip6)' > "$T/net.txt" 2> "$D/tcpdump.err" &)
  echo "offs $(date +%H:%M:%S)" >> "$D/times.txt"; stage "offw|$OURS|$D/windows.flags|$OFF" "offm|$OURS|$D/macos.flags|$OFF" "offl|$OURS|$D/linux.flags|$OFF"
  echo "one $(date +%H:%M:%S)" >> "$D/times.txt"; stage "one|$OURS|$D/macos.flags"
  echo "chromes $(date +%H:%M:%S)" >> "$D/times.txt"; stage "chrome1|$REAL|-" "chrome2|$REAL|-"
  echo "end $(date +%H:%M:%S)" >> "$D/times.txt"; sudo pkill tcpdump; sleep 2; cp "$T/net.txt" "$D/net.txt"; head -c 3000000 "$D/net.txt" > "$D/net.cut"; mv "$D/net.cut" "$D/net.txt"
fi
exit 0
