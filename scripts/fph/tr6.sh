#!/bin/bash
# tr2.sh <flag file or "stock">…: what the page reads, for each profile, on a runner; only into ./result
set +e; T="${RUNNER_TEMP//\\//}"; O="$PWD/result"; mkdir -p "$O"; i=0; export GOOGLE_API_KEY=no GOOGLE_DEFAULT_CLIENT_ID=no GOOGLE_DEFAULT_CLIENT_SECRET=no
gh run download 51759125557 -R aliasmode/aliasmode-firefox -n AliasModeFontPacks -D "$T/packs" > /dev/null 2>&1; ls "$T/packs" | tr '\n' ' '
unz(){ mkdir -p "$2"; if command -v 7z > /dev/null; then (cd "$2" && 7z x -y "$1" > /dev/null); else (cd "$2" && unzip -q -o "$1"); fi; }
case $RUNNER_OS in
 Windows) gh release download gates-candidate-chromium-160-49 -R aliasmode/aliasmode-chromium -p '*windows-x64.zip' -D "$T/c"; unz "$(ls "$T"/c/*.zip)" "$T/c/x"; X=$(find "$T/c/x" -name chrome.exe | head -1)
   curl -sSfo "$T/s.zip" https://storage.googleapis.com/chrome-for-testing-public/160.0.8195.83/win64/chrome-win64.zip; unz "$T/s.zip" "$T/stock"; S=$(find "$T/stock" -name chrome.exe | head -1); for d in "$(dirname "$X")" "$(dirname "$S")"; do MSYS_NO_PATHCONV=1 icacls "$(cygpath -w "$d")" /grant '*S-1-15-2-2:(OI)(CI)(RX)' /T > /dev/null; done; tzutil /s "Central Standard Time";;
 macOS) gh release download gates-candidate-chromium-160-mac-11 -R aliasmode/aliasmode-chromium -p 'aliasmode-chromium-*macos-arm64.zip' -D "$T/c"; mkdir -p "$T/c/x"; ditto -x -k "$(ls "$T"/c/aliasmode-chromium-*.zip | head -1)" "$T/c/x"; X=$(find "$T/c/x" -path '*Contents/MacOS/*' -type f -perm +111 | grep -v Framework | head -1)
   curl -sSfo "$T/s.zip" https://storage.googleapis.com/chrome-for-testing-public/160.0.8195.83/mac-arm64/chrome-mac-arm64.zip; ditto -x -k "$T/s.zip" "$T/stock"; S=$(find "$T/stock" -path '*Contents/MacOS/*' -type f -perm +111 | grep -v Framework | head -1); export TZ=America/Chicago;;
esac
for k in windows macos; do z=$(ls "$T"/packs/aliasmode-fonts-$k-*.zip 2>/dev/null | head -1); [ -n "$z" ] && unz "$z" "$T/f-$k"; done
nat(){ command -v cygpath > /dev/null && cygpath -w "$1" || echo "$1"; }
fd(){ [ -d "$1/fonts" ] && echo "$1/fonts" || echo "$1"; }; WF=$(nat "$(fd "$T/f-windows")"); MF=$(nat "$(fd "$T/f-macos")"); ls "$T/f-macos" | head -3 | tr '\n' ' '; echo "ours ${X:+found} stock ${S:+found}"
node -e 'const fs=require("fs"),e=JSON.parse(fs.readFileSync("scripts/fph/e.json","utf8")),r=process.argv[1];for(const k in e)if(k!=="man"){fs.mkdirSync(r+"/x-"+k,{recursive:true});fs.writeFileSync(r+"/x-"+k+"/manifest.json",e.man);fs.writeFileSync(r+"/x-"+k+"/a.js",e[k])}' "$T"
for v in "$@"; do i=$((i+1)); IFS=: read -r f k x <<< "$v"; k=${k:-none}; A=(); while IFS= read -r l; do A+=("$l"); done < <(grep -v '^--password-store' "scripts/fph/$f.flags" | tr -d '\r')
 B=(); for a in "${A[@]}"; do case $a in --aliasmode-windows-fonts=*) [ "$RUNNER_OS" = Windows ] || B+=("--aliasmode-windows-fonts=$WF");; --aliasmode-mac-fonts=*) [ "$RUNNER_OS" = macOS ] || B+=("--aliasmode-mac-fonts=$MF");; *) B+=("$a");; esac; done
 [ "$k" = none ] || B+=("--load-extension=$(nat "$T/x-$k")")
 IFS=+ read -r -a Y <<< "$x"; for y in "${Y[@]}"; do if [ "$y" = ttl ]; then MSYS_NO_PATHCONV=1 netsh int ipv4 set global defaultcurhoplimit=64; MSYS_NO_PATHCONV=1 netsh int ipv6 set global defaultcurhoplimit=64; else B+=("$y"); fi; done
 WAIT=${VW:-22000} PORT=$((31500+i)) node scripts/fph/hands.mjs "$O/$f-$k-$i.json" fp "$X" "${B[@]}" > /dev/null 2>&1; [ -s "$O/$f-$k-$i.json" ] && echo "visited $i"; sleep 18; done
true
