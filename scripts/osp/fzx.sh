#!/bin/bash
# fzx.sh <chromium|firefox> <own system> <out dir>: the random comparison pages in stock and in ours, on a runner
set +e; set +m; [[ "$PROBELIST" = *fzreq* ]] && { (nohup node scripts/osp/fzreqserver.mjs > /dev/null 2>&1 &); sleep 2; }; E=$1; OWN=$2; D=$3; mkdir -p "$D"; T="${RUNNER_TEMP//\\//}"; P=${PROBELIST:-fz2d fz2e fzsvg fzlay8 fzaud fzgeo fzwork fzexp fzintl fzvid fzgl fzapi fzapiw fzrtc fzcodec}
if [ $E = firefox ]; then
  for w in stock:1 $OWN:1 stock:2 $(for o in windows macos linux; do [ $o = $OWN ] || echo $o:1; done); do who=${w%:*}
    # RATIO: another pixel ratio than the computer's
    fx=$FFOURS; unset MOREPREFS; L=(); [ -n "$RATIO" ] && L+=('"\"layout.css.devPixelsPerPx\", \"'$RATIO'\""')
    [ $who = stock ] && { fx=$FFSTOCK; [ "$RUNNER_OS" = Windows ] && L+=('"\"webgl.force-enabled\", '${FORCEGL:-true}'"' '"\"gfx.font_rendering.cleartype_params.gamma\", 1800"' '"\"gfx.font_rendering.cleartype_params.enhanced_contrast\", 50"'); }
    [ ${#L[@]} -gt 0 ] && export MOREPREFS="[$(IFS=,; echo "${L[*]}")]"
    NOCANVAS=1 LATE=1500000 PROBES=${P// /,} bun scripts/fflook/fflook.ts "$D/ff-$who-${w#*:}.json" "$fx" $who > "$D/ff-$who-${w#*:}.log" 2>&1; ls -la "$D/ff-$who-${w#*:}.json" | cut -c1-120; done
  # LOCS: the own system's profile with other languages, for the probe langf
  for l in $LOCS; do LOC=$l NOCANVAS=1 LATE=300000 PROBES=langf bun scripts/fflook/fflook.ts "$D/ff-loc-$l.json" "$FFOURS" $OWN > "$D/ff-loc-$l.log" 2>&1; done; exit 0; fi
native() { if [ "$RUNNER_OS" = Windows ]; then cygpath -w "$1"; else echo "$1"; fi; }
for n in windows macos; do mkdir -p "$T/fp/$n"; z="$T/packs-served/aliasmode-fonts-$n-3.zip"; if [ "$RUNNER_OS" = Windows ]; then 7z x -y "-o$(cygpath -w "$T/fp/$n")" "$(cygpath -w "$z")" > /dev/null; else unzip -q -o "$z" -d "$T/fp/$n"; fi; echo "fonts of $n: $(ls "$T/fp/$n" | wc -l)"; done
# macOS has bash 3.2, which knows no mapfile
flags() { local l; F=(); while IFS= read -r l || [ -n "$l" ]; do F+=("$l"); done; { [ "$RUNNER_OS" = macOS ] || [ -n "$RATIO" ]; } && F+=(--force-device-scale-factor=${RATIO:-1}); }
export WINFONTS="$(native "$T/fp/windows")" MACFONTS="$(native "$T/fp/macos")"
for o in windows macos linux; do s=0; [ $o = $OWN ] && [ "$RUNNER_OS" = Windows ] && s=1
  OWN=$OWN bun scripts/osp/appargs.ts "$PWD" "$OURS" $o 701 $s 2> "$D/flags-$o.err" | tr -d '\r' | sed -E 's/^--fingerprint-noise=.*/--fingerprint-noise=2,fonts=0,text=0,emoji=0,curves=0,gradients=0,webgl=0/' > "$D/flags-$o.txt"; done; wc -l "$D"/flags-*.txt
W=$(grep -h -- '^--window-size\|^--text-' "$D/flags-$OWN.txt" | tr '\n' ' '); W="$W $STOCKMORE"; X=(); [ -n "$RATIO" ] && X=(--force-device-scale-factor=$RATIO); [ "$RUNNER_OS" = macOS ] && X=(--use-mock-keychain --force-device-scale-factor=${RATIO:-1})
one() { n=$1; x=$2; p=$3; shift 3; [ $p = early ] && { LATE=0 LIMIT=200 node scripts/osp/pf.mjs "scripts/osp/$p.js" "$D/$n.$p.json" "$x" chromium --remote-debugging-port=0 "${X[@]}" "$@" > "$D/$n.$p.err" 2>&1; return; }; PROBE=./$p.js ONCE=1 SANDBOX=1 node scripts/osp/p.mjs "$x" "${X[@]}" "$@" > "$D/$n.$p.json" 2> "$D/$n.$p.err"; }
i=0; go() { one "$@" & i=$((i+1)); [ $((i%2)) = 0 ] && wait; }
for p in $P; do
  flags < "$D/flags-$OWN.txt"
  # REPEAT: more starts of the own system only, for results that change from start to start
  if [ -n "$REPEAT" ]; then for k in $(seq 1 $REPEAT); do go stock$k "$CHROME" $p $W --test-type --disable-field-trial-config; go own$k "$OURS" $p "${F[@]}"; done; continue; fi
  go stock1 "$CHROME" $p $W --test-type --disable-field-trial-config; go own1 "$OURS" $p "${F[@]}"; go stock2 "$CHROME" $p $W --test-type; go own2 "$OURS" $p "${F[@]}"
  for o in windows macos linux; do [ $o = $OWN ] && continue; flags < "$D/flags-$o.txt"; go $o "$OURS" $p "${F[@]}"; done
  if [ "$RUNNER_OS" = Windows ] && [[ $p =~ ^(fz2d|fz2e|fzsvg|fzwork|fzgl|fzvid)$ ]]; then G=(--ignore-gpu-blocklist --enable-features=AllowD3D11WarpFallback); flags < <(grep -v 'enable-features\|disable-features' "$D/flags-$OWN.txt")
    go gstock1 "$CHROME" $p $W --test-type --disable-field-trial-config "${G[@]}"; go gown1 "$OURS" $p "${F[@]}" "${G[@]}"; fi
done; wait
for l in $LOCS; do flags < <(sed -E "s/^--fingerprint-locale=.*/--fingerprint-locale=$l/" "$D/flags-$OWN.txt"); go loc-$l "$OURS" langf "${F[@]}"; done; wait; ls -la "$D" | awk '{print $5,$NF}' | grep json
