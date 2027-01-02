#!/bin/bash
# tsx.sh <own system> <out dir>: the page in PAGE64 with normal Chrome, the installed Chrome, our own profiles and foreign ones (new engine and public one), one after the other, two rounds
set +e; set +m; OWN=$1; D=$2; mkdir -p "$D"; O=scripts/osp; T="${RUNNER_TEMP//\\//}"; export GOOGLE_API_KEY=no GOOGLE_DEFAULT_CLIENT_ID=no GOOGLE_DEFAULT_CLIENT_SECRET=no
native() { if [ "$RUNNER_OS" = Windows ]; then cygpath -w "$1"; else echo "$1"; fi; }
for n in windows macos; do mkdir -p "$T/fp/$n"; z="$T/packs-served/aliasmode-fonts-$n-3.zip"; if [ "$RUNNER_OS" = Windows ]; then 7z x -y "-o$(cygpath -w "$T/fp/$n")" "$(cygpath -w "$z")" > /dev/null; else unzip -q -o "$z" -d "$T/fp/$n"; fi; done
export WINFONTS="$(native "$T/fp/windows")" MACFONTS="$(native "$T/fp/macos")"
if [ "$RUNNER_OS" = Linux ]; then Xvfb :99 -screen 0 1920x1080x24 -nolisten tcp > /dev/null 2>&1 & sleep 2; export DISPLAY=:99 ALIASMODE_HOST_SCREEN=1920x1080 ALIASMODE_HOST_AVAIL=1920x1080; openbox > /dev/null 2>&1 & sleep 1; fi
fl() { OWN=$OWN bun $O/appargs.ts "$1" "$2" $3 $4 $5 2> "$D/$6.err" | tr -d '\r' > "$D/$6.flags"; [ "$RUNNER_OS" = macOS ] && echo --force-device-scale-factor=1 >> "$D/$6.flags"; }
s=1; [ "$RUNNER_OS" = macOS ] && s=0
for k in 701 702; do for o in windows macos linux; do fl "$PWD" "$OURS" $o $k 0 $o-$k; done; fl "$PWD" "$OURS" $OWN $k $s soft-$k; fl "$OLDAPP" "$PUB" $OWN $k $s pubown-$k; fl "$OLDAPP" "$PUB" windows $k 0 pubwin-$k; done
case "$RUNNER_OS" in Windows) REAL="C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";; macOS) REAL="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";; *) REAL=$(command -v google-chrome);; esac
v() { n=$1; e=$2; f=$3; shift 3; a=(); [ "$f" = - ] || while IFS= read -r l; do a+=("$l"); done < "$f"; node $O/tsx.mjs "$D/$n" "$PAGE64" "$e" "${a[@]}" "$@"; }
for r in 1 2; do k=70$r; v stock-$r "$CHROME" -; [ -e "$REAL" ] && v real-$r "$REAL" -
  v own-card-$r "$OURS" "$D/$OWN-$k.flags"; [ $s = 1 ] && v own-soft-$r "$OURS" "$D/soft-$k.flags"; v pub-own-$r "$PUB" "$D/pubown-$k.flags"
  for o in windows macos linux; do [ $o = $OWN ] || v $o-$r "$OURS" "$D/$o-$k.flags"; done; v pub-windows-$r "$PUB" "$D/pubwin-$k.flags"; done
v stockgl "$CHROME" - --ignore-gpu-blocklist --enable-unsafe-swiftshader; exit 0
