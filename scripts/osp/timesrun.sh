#!/bin/bash
# timesrun.sh <out folder>: the time of every event of a real hand, in the normal browsers of this runner and, with CLAIMS="…", in ours
O=$1; mkdir -p "$O"; H=scripts/osp; PY=python3; command -v python3 >/dev/null || PY=python; LIMIT() { if command -v timeout >/dev/null; then timeout 170 "$@"; else perl -e 'alarm shift; exec @ARGV' 170 "$@"; fi; }
run() { n=$1; shift; for t in 1 2; do LIMIT $PY $H/hand.py "$O/$n.json" "$@"; $PY -c "import json,sys; sys.exit(0 if not json.load(open(sys.argv[1], encoding='utf-8')).get('problem') else 1)" "$O/$n.json" && break; done; }
base="--fingerprint=1008532409 --fingerprint-noise=2,fonts=0,text=0,emoji=0,curves=0,gradients=0,webgl=0 --fingerprint-media-catalogue=2 --fingerprint-gpu-catalogue=2 --fingerprint-timezone=America/Chicago --fingerprint-locale=en-US --allow-browser-signin=false"
more=; [ "$RUNNER_OS" = Windows ] && more=--remote-debugging-port=0
export TIMES=1 REPEAT=3 STEPS="click,a with numlock,shift a,numpad1,hold a,double click,drag,right click,close menu,middle click,stop auto,wheel 1,page arrow,page space,field home,field down,field all,field copy,field paste,field backspace,field enter"
run stock chromium "$CHROME" - --test-type --disable-field-trial-config --force-device-scale-factor=1 $more
run ffstock firefox "$FFSTOCK"
for c in ${CLAIMS:-}; do run cr-$c chromium "$OURS" - $base --fingerprint-platform=$c; bun $H/handcfg.ts $c "$O/cfg-$c.json"; run ff-$c firefox "$FFOURS" "$O/cfg-$c.json"; done
$PY $H/pairs.py "$O"/*stock.json
