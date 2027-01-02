#!/bin/bash
# tsf.sh <own system> <out dir>: the page in PAGE64 with normal Firefox and with our Firefox as the app opens it: a Windows, a Mac and a Linux profile, two rounds
set +e; set +m; OWN=$1; D=$2; mkdir -p "$D"; T="${RUNNER_TEMP//\\//}"
[ "$RUNNER_OS" = Windows ] && D="$(cygpath -m "$D")"
if [ "$RUNNER_OS" = Linux ]; then (Xvfb :99 -screen 0 1920x1080x24 -nolisten tcp > /dev/null 2>&1 &); sleep 2; export DISPLAY=:99; (openbox > /dev/null 2>&1 &); sleep 1; fi
W=45; [ "$RUNNER_OS-$RUNNER_ARCH" = Windows-ARM64 ] && W=90
v() { echo "== $1 $(date -u +%T)"; bun scripts/osp/tsf.ts "$D/$1" "$PAGE64" "$2" "$3" $W 2>&1 | grep -v "Warning: ws"; }
for r in 1 2; do for o in windows macos linux; do v $o-$r "$FFOURS" $o:70$r; done; v stock-$r "$FFSTOCK" stock; done; exit 0
