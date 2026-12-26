#!/bin/bash
# tr.sh <flag file or "stock">…: what the page reads, for each profile, on a runner; only into ./result
set +e; T="${RUNNER_TEMP//\\//}"; O="$PWD/result"; mkdir -p "$O"; i=0; export GOOGLE_API_KEY=no GOOGLE_DEFAULT_CLIENT_ID=no GOOGLE_DEFAULT_CLIENT_SECRET=no
gh release download gates-candidate-chromium-160-48 -R aliasmode/aliasmode-chromium -p '*windows-x64.zip' -D "$T/c"; (cd "$T/c" && 7z x -y ./*.zip > /dev/null); X=$(find "$T/c" -name chrome.exe | head -1)
curl -sSfo "$T/s.zip" https://storage.googleapis.com/chrome-for-testing-public/160.0.8195.83/win64/chrome-win64.zip; (cd "$T" && 7z x -y -ostock s.zip > /dev/null); S=$(find "$T/stock" -name chrome.exe | head -1); for d in "$(dirname "$X")" "$(dirname "$S")"; do MSYS_NO_PATHCONV=1 icacls "$(cygpath -w "$d")" /grant '*S-1-15-2-2:(OI)(CI)(RX)' /T > /dev/null; done; tzutil /s "Central Standard Time"
powershell -c "Set-DisplayResolution -Width 1920 -Height 1080 -Force" > /dev/null 2>&1
echo "ours ${X:+found} stock ${S:+found}"
for f in "$@"; do i=$((i+1)); if [ "${f%%:*}" = stock ]; then P=$S; A=("--window-size=1200,900" "--ignore-gpu-blocklist" "--enable-features=AllowD3D11WarpFallback"); n=stock; else P=$X; mapfile -t A < <(grep -vE '^--(aliasmode-(windows|mac)-fonts|password-store)' "scripts/fph/$f.flags" | tr -d '\r'); n=$f; fi
 WAIT=26000 timeout 100 node scripts/fph/trall.mjs "$O/$n-$i.json" https://demo.fingerprint.com/playground "$P" "${A[@]}" 2>&1 | grep -oE "^page [0-9]+ answers (true|false)|^[0-9]+ distinct calls" ; sleep 6
 WAIT=24000 PORT=$((31500+i)) timeout 110 node scripts/fph/hands.mjs "$O/hands-$n-$i.json" fp "$P" "${A[@]}" > /dev/null 2>&1; sleep 15; done
true
