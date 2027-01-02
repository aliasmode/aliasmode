#!/bin/bash
# arm9.sh <out dir>: at which drawing step does the page with large letters stop on Windows ARM, in Mozilla's x64 build, in ours and in Mozilla's ARM64 build, and where
set +e; set +m; D=$1; mkdir -p "$D"; export START=0 PROBELIMIT=400000; T="${RUNNER_TEMP//\\//}"
curl -fsSL --retry 5 -o "$T/ff64.exe" "https://ftp.mozilla.org/pub/firefox/releases/163.0b7/win64/en-US/Firefox%20Setup%20163.0b7.exe"; 7z x "$T/ff64.exe" "-o$T/stock64" -y > /dev/null; rm -f "$T/stock64/core/updater.exe"
one() { n=$1; p=$2; x=$3; w=$4; L=${5:-120000}; a=$(date +%s); { LATE=$L PROBES=$p bun scripts/fflook/fflook.ts "$D/$n.json" "$x" $w 2>&1; echo "end"; } | while IFS= read -r l; do echo "$(( $(date +%s) - a )) $l"; done > "$D/$n.log"; }
stop() { powershell -NoProfile -Command "Get-CimInstance Win32_Process | Where-Object { \$_.ExecutablePath -like '*$1*' } | ForEach-Object { Stop-Process -Id \$_.ProcessId -Force -ErrorAction SilentlyContinue }"; sleep 3; }
for k in 1 2; do
  one x64-$k b_big "$T/stock64/core/firefox.exe" stock 900000 & sleep 100
  tail -n 2 "$D/x64-$k.log"
  if ! grep -q " stock b_big" "$D/x64-$k.log"; then powershell -NoProfile -File scripts/osp/stacks6.ps1 stock64 "$(cygpath -w "$D/stacks$k.txt")"; fi
  stop stock64; powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \"name='bun.exe'\" | ForEach-Object { Stop-Process -Id \$_.ProcessId -Force -ErrorAction SilentlyContinue }"; wait
  [ -f "$D/stacks$k.txt" ] && break
done
one arm-1 b_big "$FFSTOCK" stock 150000; tail -n 3 "$D/arm-1.log"
one own-1 b_big "$FFOURS" windows 100000; tail -n 3 "$D/own-1.log"
one own-2 b_big "$FFOURS" windows:b 100000; tail -n 3 "$D/own-2.log"
ls "$D" | wc -l
