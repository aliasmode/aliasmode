#!/bin/bash
# wfx.sh "<c f>" <own system> <out dir>: every probe of $PROBELIST in the normal browsers and in ours.
# Files: c-stock1 c-stock2 (normal Chrome), c-own0 (own system, exact drawing), c-ownA c-ownB (two profiles as the app starts them), c-<other system>0 and …B; the same with f- for Firefox.
set +e; set +m; EN=$1; OWN=$2; D=$3; mkdir -p "$D"; T="${RUNNER_TEMP//\\//}"; T=${T:-/tmp}; P=$PROBELIST; O=${OSP:-scripts/osp}; APP=${APP:-$PWD}; export PROBELIMIT=${PROBELIMIT:-60000}
OTHERS=$(for o in windows macos linux; do [ $o = $OWN ] || echo $o; done); [ -n "$OWNONLY" ] && OTHERS=
native() { if [ "$RUNNER_OS" = Windows ]; then cygpath -w "$1"; else echo "$1"; fi; }
if [ -z "$WINFONTS" ]; then
  for n in windows macos; do mkdir -p "$T/fp/$n"; z="$T/packs-served/aliasmode-fonts-$n-3.zip"; if [ "$RUNNER_OS" = Windows ]; then 7z x -y "-o$(cygpath -w "$T/fp/$n")" "$(cygpath -w "$z")" > /dev/null; else unzip -q -o "$z" -d "$T/fp/$n"; fi; done
  export WINFONTS="$(native "$T/fp/windows")" MACFONTS="$(native "$T/fp/macos")"; fi
# the app lays the dictionaries for hyphens, which Chrome downloads, beside the engine; Chrome for Testing brings them along
if [ -n "$RUNNER_OS" ] && [ "$RUNNER_OS" != macOS ]; then h="$(dirname "${CHROME//\\//}")/hyphen-data"; o="$(dirname "${OURS//\\//}")"; [ -d "$h" ] && [ ! -d "$o/hyphen-data" ] && cp -r "$h" "$o/"; fi
n=$(echo $P | wc -w); L=${P// /,}; i=0; both() { i=$((i+1)); [ $((i % ${ATONCE:-2})) = 0 ] && wait; }
if [[ " $EN " = *" c "* ]]; then
  for o in $OWN $OTHERS; do s=0; [ $o = $OWN ] && [ "$RUNNER_OS" != macOS ] && s=1
    for k in A:701 B:702; do OWN=$OWN bun $O/appargs.ts "$APP" "$OURS" $o ${k#*:} $s 2> "$D/flags-$o${k%:*}.err" | tr -d '\r' > "$D/flags-$o${k%:*}.txt"; [ "$RUNNER_OS" = macOS ] && echo --force-device-scale-factor=1 >> "$D/flags-$o${k%:*}.txt"; done
    sed -E '/^--fingerprint-noise=/d' "$D/flags-${o}A.txt" > "$D/flags-${o}0.txt"; echo "--fingerprint-noise=2,fonts=0,text=0,emoji=0,curves=0,gradients=0,webgl=0" >> "$D/flags-${o}0.txt"
    # the exact pictures use the usual text settings of Windows on both sides
    [ $o = windows ] && { sed -i.old -E '/^--text-(gamma|contrast)=/d' "$D/flags-windows0.txt"; printf '%s\n' --text-gamma=1.8 --text-contrast=0.5 >> "$D/flags-windows0.txt"; }; done
  W=$(grep -h -- '^--window-size' "$D/flags-${OWN}A.txt" | tr '\n' ' '); [ "$RUNNER_OS" = Windows ] && W="$W --text-gamma=1.8 --text-contrast=0.5"; X=$MOREFLAGS; [ "$RUNNER_OS" = macOS ] && X="$X --use-mock-keychain"
  c() { name=$1; exe=$2; f=$3; shift 3; node $O/wfp.mjs "$D/c-$name.json" "$exe" "$f" $L $X "$@" > "$D/c-$name.err" 2>&1; ls -la "$D/c-$name.json" 2>&1 | awk '{print $5,$NF}'; }
  c stock1 "$CHROME" - $W $STOCKMORE --test-type --disable-field-trial-config --force-device-scale-factor=1 & both; c own0 "$OURS" "$D/flags-${OWN}0.txt" & both
  c stock2 "$CHROME" - $W $STOCKMORE --test-type --force-device-scale-factor=1 & both; c ownA "$OURS" "$D/flags-${OWN}A.txt" & both; c ownB "$OURS" "$D/flags-${OWN}B.txt" & both
  for o in $OTHERS; do c ${o}0 "$OURS" "$D/flags-${o}0.txt" & both; c ${o}B "$OURS" "$D/flags-${o}B.txt" & both; done; wait
fi
if [[ " $EN " = *" f "* ]]; then
  export PROBES=$L LATE=$((n * 45000 + 90000)); i=0
  f() { name=$1; exe=$2; who=$3; unset MOREPREFS; [ $who = stock ] && [ "$RUNNER_OS" = Windows ] && export MOREPREFS='["\"webgl.force-enabled\", true", "\"gfx.font_rendering.cleartype_params.gamma\", 1800", "\"gfx.font_rendering.cleartype_params.enhanced_contrast\", 50"]'
    bun ${FFL:-scripts/fflook}/fflook.ts "$D/f-$name.json" "$exe" $who > "$D/f-$name.log" 2>&1; ls -la "$D/f-$name.json" 2>&1 | awk '{print $5,$NF}'; }
  f stock1 "$FFSTOCK" stock & both; NOCANVAS=1 f own0 "$FFOURS" $OWN & both; f stock2 "$FFSTOCK" stock & both; f ownA "$FFOURS" $OWN & both; f ownB "$FFOURS" $OWN:b & both
  for o in $OTHERS; do NOCANVAS=1 f ${o}0 "$FFOURS" $o & both; f ${o}B "$FFOURS" $o:b & both; done; wait
fi
exit 0
