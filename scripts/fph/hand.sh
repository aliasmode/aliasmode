#!/bin/bash
# hand.sh <flag file or "stock">…: hands-off Fingerprint visits one after the other on a runner; the answers only go to ../result
set +e; T="${RUNNER_TEMP//\\//}"; O="$PWD/result"; mkdir -p "$O"; i=0
export GOOGLE_API_KEY=no GOOGLE_DEFAULT_CLIENT_ID=no GOOGLE_DEFAULT_CLIENT_SECRET=no
case $RUNNER_OS in
 Windows) gh release download gates-candidate-chromium-160-48 -R aliasmode/aliasmode-chromium -p '*windows-x64.zip' -D "$T/c"; (cd "$T/c" && 7z x -y ./*.zip > /dev/null); X=$(find "$T/c" -name chrome.exe | head -1)
   curl -sSfo "$T/s.zip" https://storage.googleapis.com/chrome-for-testing-public/160.0.8195.83/win64/chrome-win64.zip; (cd "$T" && 7z x -y -ostock s.zip > /dev/null); S=$(find "$T/stock" -name chrome.exe | head -1); for d in "$(dirname "$X")" "$(dirname "$S")"; do MSYS_NO_PATHCONV=1 icacls "$(cygpath -w "$d")" /grant '*S-1-15-2-2:(OI)(CI)(RX)' /T > /dev/null; done; tzutil /s "Central Standard Time";;
 Linux) gh release download gates-candidate-chromium-160-47 -R aliasmode/aliasmode-chromium -p '*linux*' -D "$T/c" || true;;
esac
echo "ours ${X:+found} stock ${S:+found}"
for f in "$@"; do i=$((i+1)); if [ "${f%%:*}" = stock ]; then P=$S; A=("--window-size=1600,1000"); n=stock; else P=$X; mapfile -t A < <(grep -vE '^--(aliasmode-(windows|mac)-fonts|password-store)' "scripts/fph/$f.flags" | tr -d '\r'); n=$f; fi
 WAIT=24000 PORT=$((31500+i)) timeout 110 node scripts/fph/hands.mjs "$O/$n-$i.json" fp "$P" "${A[@]}" > /dev/null 2>&1; [ -s "$O/$n-$i.json" ] && echo "visited $i" || echo "FAIL $i"; sleep 20; done
true
