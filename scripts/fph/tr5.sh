#!/bin/bash
# tr2.sh <flag file or "stock">…: what the page reads, for each profile, on a runner; only into ./result
set +e; T="${RUNNER_TEMP//\\//}"; O="$PWD/result"; mkdir -p "$O"; i=0; export GOOGLE_API_KEY=no GOOGLE_DEFAULT_CLIENT_ID=no GOOGLE_DEFAULT_CLIENT_SECRET=no
gh run download 51759125557 -R aliasmode/aliasmode-firefox -n AliasModeFontPacks -D "$T/packs" > /dev/null 2>&1; ls "$T/packs" | tr '\n' ' '
unz(){ mkdir -p "$2"; if command -v 7z > /dev/null; then (cd "$2" && 7z x -y "$1" > /dev/null); else (cd "$2" && unzip -q -o "$1"); fi; }
case $RUNNER_OS in
 Windows) gh release download gates-candidate-chromium-160-48 -R aliasmode/aliasmode-chromium -p '*windows-x64.zip' -D "$T/c"; unz "$(ls "$T"/c/*.zip)" "$T/c/x"; X=$(find "$T/c/x" -name chrome.exe | head -1)
   curl -sSfo "$T/s.zip" https://storage.googleapis.com/chrome-for-testing-public/160.0.8195.83/win64/chrome-win64.zip; unz "$T/s.zip" "$T/stock"; S=$(find "$T/stock" -name chrome.exe | head -1); for d in "$(dirname "$X")" "$(dirname "$S")"; do MSYS_NO_PATHCONV=1 icacls "$(cygpath -w "$d")" /grant '*S-1-15-2-2:(OI)(CI)(RX)' /T > /dev/null; done; tzutil /s "Central Standard Time";;
 macOS) gh release download gates-candidate-chromium-160-mac-11 -R aliasmode/aliasmode-chromium -p 'aliasmode-chromium-*macos-arm64.zip' -D "$T/c"; mkdir -p "$T/c/x"; ditto -x -k "$(ls "$T"/c/aliasmode-chromium-*.zip | head -1)" "$T/c/x"; X=$(find "$T/c/x" -path '*Contents/MacOS/*' -type f -perm +111 | grep -v Framework | head -1)
   curl -sSfo "$T/s.zip" https://storage.googleapis.com/chrome-for-testing-public/160.0.8195.83/mac-arm64/chrome-mac-arm64.zip; ditto -x -k "$T/s.zip" "$T/stock"; S=$(find "$T/stock" -path '*Contents/MacOS/*' -type f -perm +111 | grep -v Framework | head -1); export TZ=America/Chicago;;
esac
for k in windows macos; do z=$(ls "$T"/packs/aliasmode-fonts-$k-*.zip 2>/dev/null | head -1); [ -n "$z" ] && unz "$z" "$T/f-$k"; done
nat(){ command -v cygpath > /dev/null && cygpath -w "$1" || echo "$1"; }
fd(){ [ -d "$1/fonts" ] && echo "$1/fonts" || echo "$1"; }; WF=$(nat "$(fd "$T/f-windows")"); MF=$(nat "$(fd "$T/f-macos")"); ls "$T/f-macos" | head -3 | tr '\n' ' '; echo "ours ${X:+found} stock ${S:+found}"
for f in "$@"; do i=$((i+1)); if [ "${f%%:*}" = stock ]; then P=$S; A=("--window-size=1200,900" "--ignore-gpu-blocklist" "--enable-features=AllowD3D11WarpFallback"); n=stock; else P=$X; mapfile -t A < <(grep -v '^--password-store' "scripts/fph/$f.flags" 2>/dev/null | tr -d '\r') 2>/dev/null || { A=(); while IFS= read -r l; do A+=("$l"); done < <(grep -v '^--password-store' "scripts/fph/$f.flags"); }; n=$f; fi
 B=(); for a in "${A[@]}"; do case $a in --aliasmode-windows-fonts=*) [ "$RUNNER_OS" = Windows ] || B+=("--aliasmode-windows-fonts=$WF");; --aliasmode-mac-fonts=*) [ "$RUNNER_OS" = macOS ] || B+=("--aliasmode-mac-fonts=$MF");; *) B+=("$a");; esac; done
 WRK=1 MORE=1 WAIT=26000 ALARM=100 node scripts/fph/trw.mjs "$O/$n-$i.json" https://demo.fingerprint.com/playground "$P" "${B[@]}" 2>&1 | grep -oE "^page [0-9]+ answers (true|false)|^[0-9]+ distinct calls" ; sleep 6
 WAIT=24000 PORT=$((31500+i)) node scripts/fph/hands.mjs "$O/hands-$n-$i.json" fp "$P" "${B[@]}" > /dev/null 2>&1; sleep 15; done
true
