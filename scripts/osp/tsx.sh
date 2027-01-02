#!/bin/bash
# boot.sh <own system> <out dir>: the first second of a page
set +e; set +m; OWN=$1; D=$2; mkdir -p "$D"; O=scripts/osp; T="${RUNNER_TEMP//\\//}"; export GOOGLE_API_KEY=no GOOGLE_DEFAULT_CLIENT_ID=no GOOGLE_DEFAULT_CLIENT_SECRET=no
native() { if [ "$RUNNER_OS" = Windows ]; then cygpath -w "$1"; else echo "$1"; fi; }
for n in windows macos; do mkdir -p "$T/fp/$n"; z="$T/packs-served/aliasmode-fonts-$n-3.zip"; if [ "$RUNNER_OS" = Windows ]; then 7z x -y "-o$(cygpath -w "$T/fp/$n")" "$(cygpath -w "$z")" > /dev/null; else unzip -q -o "$z" -d "$T/fp/$n"; fi; done
export WINFONTS="$(native "$T/fp/windows")" MACFONTS="$(native "$T/fp/macos")"
fl() { OWN=$OWN bun $O/appargs.ts "$1" "$2" $3 $4 $5 2> "$D/$6.err" | tr -d '\r' > "$D/$6.flags"; }
fl "$PWD" "$OURS" $OWN 701 1 soft; fl "$PWD" "$OURS" $OWN 701 0 card
printf -- '--disable-field-trial-config\n' > "$D/nft.flags"; BETA=
if [ "$RUNNER_OS" = Windows ]; then curl -fsSL --retry 6 --retry-all-errors -o "$T/chrome-setup.exe" https://dl.google.com/release2/chrome/adw332sppdjebm6drwvm3klcy6uq_160.0.8195.19/160.0.8195.19_chrome_installer_uncompressed.exe
  powershell -NoProfile -Command "Start-Process '$(native "$T/chrome-setup.exe")' -Wait -ArgumentList '--system-level --do-not-launch-chrome'; (Get-Item 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe').VersionInfo.ProductVersion"; BETA='C:\Program Files\Google\Chrome\Application\chrome.exe'; fi
timeout 1500 node $O/boot2.mjs "$D" ${ROUNDS:-8} "cft=$CHROME" "nft=$CHROME=$(native "$D/nft.flags")" ${BETA:+"beta~=$BETA"} "soft~=$OURS=$(native "$D/soft.flags")" "bare=$OURS" 2>&1 | tee "$D/boot.log"; exit 0
