#!/bin/bash
set +e; set +m; OWN=$1; D=$2; mkdir -p "$D"; O=scripts/osp; T="${RUNNER_TEMP//\\//}"; export GOOGLE_API_KEY=no GOOGLE_DEFAULT_CLIENT_ID=no GOOGLE_DEFAULT_CLIENT_SECRET=no
SH=--aliasmode-shared-downloads=$T/shared/files
for n in windows macos; do mkdir -p "$T/fp/$n"; if [ "$OWN" = windows ]; then 7z x -y "-o$T/fp/$n" "$T/packs-served/aliasmode-fonts-$n-3.zip" > /dev/null; else unzip -q -o "$T/packs-served/aliasmode-fonts-$n-3.zip" -d "$T/fp/$n"; fi; done
export WINFONTS="$T/fp/windows" MACFONTS="$T/fp/macos"
for o in windows linux macos; do OWN=$OWN bun $O/appargs.ts "$PWD" "$OURS" $o 701 0 2> "$D/$o.err" | tr -d '\r' > "$D/$o.flags"; echo --force-device-scale-factor=1 >> "$D/$o.flags"; done
OWN=$OWN bun $O/appargs.ts "$PWD" "$OURS" $OWN 702 0 2> "$D/own2.err" | tr -d '\r' > "$D/own2.flags"; echo --force-device-scale-factor=1 >> "$D/own2.flags"
say() { echo "$1 $(date +%H:%M:%S)" >> "$D/times.txt"; }
stage() { local P=() x n e f m; for x in "$@"; do IFS='|' read -r n e f s m <<< "$x"; node $O/dl.mjs "$D/$n.json" "$e" "$f" $s $m > "$D/$n.log" 2>&1 & P+=($!); done; wait "${P[@]}"; }
if [ "$OWN" = windows ]; then
  REAL="C:/Program Files/Google/Chrome/Application/chrome.exe"; MSYS_NO_PATHCONV=1 wevtutil sl Microsoft-Windows-DNS-Client/Operational /e:true /ms:104857600; S=$(powershell -Command "(Get-Date).ToString('o')" | tr -d '\r')
  say three; stage "w|$OURS|$D/windows.flags|170|$SH" "l|$OURS|$D/linux.flags|170|$SH" "m|$OURS|$D/macos.flags|170|$SH"; ls -la "$T/shared/files" | awk '{print $5}' > "$D/shared.txt"
  say fourth; stage "last|$OURS|$D/own2.flags|130|$SH"; powershell -ExecutionPolicy Bypass -File $O/past.ps1 "$(cygpath -w "$D/system.json")" "$S" > "$D/system.log" 2>&1
  say chrome; stage "chrome|$REAL|-|90|"; powershell -ExecutionPolicy Bypass -File $O/past.ps1 "$(cygpath -w "$D/system2.json")" "$S" > "$D/system2.log" 2>&1
else
  REAL="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
  (sudo tcpdump -i pktap,all -k NP -n -l 'not host 127.0.0.1 and not host ::1 and (udp or (tcp[tcpflags] & 2 != 0) or ip6)' > "$T/net.txt" 2> "$D/tcpdump.err" &)
  say three; stage "w|$OURS|$D/windows.flags|210|$SH" "l|$OURS|$D/linux.flags|210|$SH" "m|$OURS|$D/macos.flags|210|$SH"; ls -la "$T/shared/files" | awk '{print $5}' > "$D/shared.txt"
  say fourth; stage "last|$OURS|$D/own2.flags|170|$SH"
  say chrome; stage "chrome|$REAL|-|130|"
  say end; sudo pkill tcpdump; sleep 2; head -c 3000000 "$T/net.txt" > "$D/net.txt"
fi
exit 0
