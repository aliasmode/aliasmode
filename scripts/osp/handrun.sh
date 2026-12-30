#!/bin/bash
# handrun.sh <out folder>: the normal browsers of this runner and ours in three claims, one after another, under a real hand
O=$1; mkdir -p "$O"; H=scripts/osp; PY=python3; command -v python3 >/dev/null || PY=python; LIMIT() { if command -v timeout >/dev/null; then timeout 170 "$@"; else perl -e 'alarm shift; exec @ARGV' 170 "$@"; fi; }
run() { n=$1; shift; for t in 1 2; do LIMIT $PY $H/hand.py "$O/$n.json" "$@"; $PY -c "import json,sys; sys.exit(0 if not json.load(open(sys.argv[1], encoding='utf-8')).get('problem') else 1)" "$O/$n.json" && break; done; }
base="--fingerprint=1008532409 --fingerprint-noise=2,fonts=0,webgl=0 --fingerprint-media-catalogue=2 --fingerprint-gpu-catalogue=2 --fingerprint-timezone=America/Chicago --fingerprint-locale=en-US --allow-browser-signin=false --force-prefers-no-reduced-motion --disable-features=DeviceBoundSessions,EnableBoundSessionCredentials,FilterInstalledAppsWinMatching"
more=; [ "$RUNNER_OS" = Windows ] && more=--remote-debugging-port=0  # without it Chrome for Testing does not open the address there
run stock chromium "$CHROME" - --test-type --disable-field-trial-config $more
for c in windows macos linux; do run cr-$c chromium "$OURS" - $base --fingerprint-platform=$c; done
run ffstock firefox "$FFSTOCK"
for c in windows macos linux; do bun $H/handcfg.ts $c "$O/cfg-$c.json"; run ff-$c firefox "$FFOURS" "$O/cfg-$c.json"; done
ls -la "$O" | awk '{print $5, $9}'
