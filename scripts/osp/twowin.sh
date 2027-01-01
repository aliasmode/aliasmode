#!/bin/bash
# twowin.sh <percent of the main screen> <left> <top> <out dir>: a second, virtual monitor (100%) beside the main screen of a Windows runner; mon2.ts for normal browsers and ours, ours also with the app's window watcher
set +e; set +m; PC=$1; L=$2; TP=$3; O=$4; mkdir -p "$O"; X=scripts/osp; export OUT="$O" GOOGLE_API_KEY=no GOOGLE_DEFAULT_CLIENT_ID=no GOOGLE_DEFAULT_CLIENT_SECRET=no
powershell -NoProfile -Command "if (Get-Command Set-DisplayResolution -ErrorAction SilentlyContinue) { Set-DisplayResolution -Width 1920 -Height 1080 -Force }"
[ "$PC" = 100 ] || powershell -NoProfile -ExecutionPolicy Bypass -File $X/dpi.ps1 $PC 2>&1 | tr -d '\r' | tee "$O/dpi.txt" | head -5
powershell -NoProfile -ExecutionPolicy Bypass -File $X/addmon.ps1 $L $TP 2>&1 | tr -d '\r' | tee "$O/addmon.txt" | cut -c1-300 | tail -n 30
s=$(python -c "print('%g' % ($PC/100))" | tr -d '\r'); page() { python -c "print(round(1920/$1), round(1080/$1))" | tr -d '\r'; }
export X2=$(python -c "print(round($L/($PC/100)))" | tr -d '\r') NOSIZE= POPJS=1 ONLYPOP="pop here,pop no place"; echo "second monitor at $X2 (page units), scale $s"
go() { local n=$1; shift; echo "== $PC $n $3 $4x$5"; timeout 110 bun $X/mon2.ts "$n" "$@" 2>&1 | cut -c1-240 | tee "$O/$n.txt"; taskkill //F //IM chrome.exe //IM aliasmode.exe //IM firefox.exe > /dev/null 2>&1; sleep 1; }
go crstock chromium "$CHROME" none 1920 1080; go ffstock firefox "$FFSTOCK" none 1920 1080
export SCALE=$s FITFILE="$(cygpath -m "$PWD")/window-fit.ts" FIT=1; go cr-windows chromium "$OURS" windows $(page $s); [ "$PC" = 100 ] || go cr-linux chromium "$OURS" linux $(page $s)
export SCALE=1; go cr-macos chromium "$OURS" macos 1920 1080; [ "$PC" = 100 ] && go cr-linux chromium "$OURS" linux 1920 1080; unset SCALE FIT
go ff-windows firefox "$FFOURS" windows $(page $s); go ff-linux firefox "$FFOURS" linux $(page $s); export FFSCALE=1; go ff-macos firefox "$FFOURS" macos 1920 1080
exit 0
