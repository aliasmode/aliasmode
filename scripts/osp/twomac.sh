#!/bin/bash
# twomac.sh <out dir>: a second (virtual) display beside the main one of this Mac: once an external monitor (ratio 1), once a Retina one (ratio 2); mon2.ts for normal browsers and ours
# CHROME, FFSTOCK, OURS, FFOURS = the four programs
set +e; set +m
O=$1; mkdir -p "$O"; T=$RUNNER_TEMP; X=scripts/osp
clang -fobjc-arc -framework Cocoa -framework CoreGraphics -o "$T/vdisp" $X/vdisp.m > "$O/clang.txt" 2>&1 || { echo "clang failed"; head -20 "$O/clang.txt"; exit 1; }
limit() { perl -e 'alarm shift; exec @ARGV' "$@"; }
for size in 1920x1080x96x0 3024x1964x254x1; do
  IFS=x read -r W H PPI HI <<< "$size"; D=$O/$W; mkdir -p "$D"
  "$T/vdisp" $W $H $PPI $HI 0 > "$D/vdisp.txt" 2>&1 & V=$!
  for i in $(seq 60); do grep -q "^ready\|^failed" "$D/vdisp.txt" && break; kill -0 $V 2>/dev/null || break; sleep 0.5; done
  cat "$D/vdisp.txt"; grep -q "^ready" "$D/vdisp.txt" || { kill -9 $V 2>/dev/null; echo "no second display $size"; continue; }
  X2=$(grep "^display" "$D/vdisp.txt" | grep "main 0" | tail -n 1 | sed -E 's/.*frame \{\{([-0-9.]+), .*/\1/' | cut -d. -f1); export X2 OUT="$D" MORE=--use-mock-keychain POPJS=1 ONLYPOP="pop here,pop no place"; echo "second display at $X2"
  for r in "crstock chromium none 1920 1080" "ffstock firefox none 1920 1080" "cr-macos chromium macos 1920 1080" "cr-windows chromium windows 1920 1080" "cr-linux chromium linux 1920 1080" "ff-macos firefox macos 1920 1080" "ff-windows firefox windows 1920 1080" "ff-linux firefox linux 1920 1080"; do
    set -- $r; case $1 in crstock) P=$CHROME;; ffstock) P=$FFSTOCK;; cr-*) P=$OURS;; *) P=$FFOURS;; esac
    echo "== $W $1 $3 $4x$5"; limit 110 bun $X/mon2.ts "$1" "$2" "$P" "$3" "$4" "$5" 2>&1 | cut -c1-240 | tee "$D/$1.txt"
    pkill -9 -f "Contents/MacOS/aliasmode"; pkill -9 -f "Contents/MacOS/firefox"; pkill -9 -f "Contents/MacOS/Chromium"; pkill -9 -f "for Testing"; sleep 1
  done
  kill -9 $V; sleep 3
done > "$O/all.txt" 2>&1
grep -c outer "$O/all.txt"; exit 0
