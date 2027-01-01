#!/bin/bash
# wine.sh <out dir>: a Windows build on a Linux computer through Wine, with claims of both kinds, and the Linux build beside it
set +e; set +m; D=$1; mkdir -p "$D"; O=scripts/osp; B=/tmp/b; export GOOGLE_API_KEY=no GOOGLE_DEFAULT_CLIENT_ID=no GOOGLE_DEFAULT_CLIENT_SECRET=no
(Xvfb :99 -screen 0 1920x1080x24 -nolisten tcp > /dev/null 2>&1 &); sleep 2; export DISPLAY=:99 ALIASMODE_HOST_SCREEN=1920x1080 ALIASMODE_HOST_AVAIL=1920x1080; (openbox > /dev/null 2>&1 &); sleep 1
export WINEPREFIX=$HOME/wp WINEARCH=win64 WINEDEBUG=-all WINEDLLOVERRIDES="mscoree=;mshtml=;winemenubuilder.exe="
for n in windows macos; do mkdir -p /tmp/fp/$n; unzip -q -o "$RUNNER_TEMP/packs-served/aliasmode-fonts-$n-3.zip" -d /tmp/fp/$n; done; export WINFONTS=/tmp/fp/windows MACFONTS=/tmp/fp/macos
wine --version; timeout 180 wineboot -i > "$D/boot.log" 2>&1; timeout 60 wine winecfg -v win11 >> "$D/boot.log" 2>&1; find /tmp/fp/windows -iname '*.ttf' -o -iname '*.ttc' -o -iname '*.otf' | while read -r f; do cp -f "$f" $WINEPREFIX/drive_c/windows/Fonts/ 2> /dev/null; done; ls $WINEPREFIX/drive_c/windows/Fonts | wc -l
cat > $B/wrun <<'W'
#!/bin/bash
# wrun <chrome.exe> [flags]: a Windows program through Wine, paths in the way of Windows
e=$1; shift; a=(); for x in "$@"; do case "$x" in --user-data-dir=/*|--aliasmode-*-fonts=/*) v=${x#*=}; x="${x%%=*}=Z:${v//\//\\}";; esac; a+=("$x"); done
exec wine "$e" --no-sandbox --test-type $WMORE "${a[@]}" >> "$WLOG" 2>&1
W
printf '#!/bin/bash\nexec %s/wrun %s "$@"\n' $B "$WOURS" > $B/wours; printf '#!/bin/bash\nexec %s/wrun %s "$@"\n' $B "$WSTOCK" > $B/wstock; chmod +x $B/wrun $B/wours $B/wstock; export WLOG=$D/wine.log
fl() { OWN=linux bun $O/appargs.ts "$PWD" "$OURS" $1 $2 0 2> "$D/$3.err" | tr -d '\r' > "$D/$3.flags"; }
for k in 701 702; do for o in windows macos linux; do fl $o $k $o-$k; done; done
v() { n=$1; e=$2; f=$3; shift 3; a=(); [ "$f" = - ] || while IFS= read -r l; do a+=("$l"); done < "$f"; timeout 120 node $O/tsx.mjs "$D/$n" "$PAGE64" "$e" "${a[@]}" "$@"; timeout 20 wineserver -k > /dev/null 2>&1; }
first=; for m in "" "--disable-gpu" "--disable-gpu --in-process-gpu" "--disable-gpu --single-process"; do export WMORE=$m; WAIT=25000 v try "$B/wstock" - ; if /usr/bin/grep -q '"ua"' "$D/try.json"; then first=1; echo "starts with: [$m]"; break; fi; done
[ -n "$first" ] || echo "no start"; echo "mode [$WMORE]"
for r in 1 2; do k=70$r; v lx-macos-$r "$OURS" "$D/macos-$k.flags"; v lx-windows-$r "$OURS" "$D/windows-$k.flags"; v lx-stock-$r "$CHROME" -
  export WAIT=45000; v w-stock-$r $B/wstock -; v w-host-$r $B/wours - --fingerprint=host; v w-windows-$r $B/wours "$D/windows-$k.flags"; v w-macos-$r $B/wours "$D/macos-$k.flags"; v w-linux-$r $B/wours "$D/linux-$k.flags"; v w-bare-$r $B/wours - --fingerprint=70$r --fingerprint-platform=windows; v w-baremac-$r $B/wours - --fingerprint=70$r --fingerprint-platform=macos; unset WAIT; done
ls -la "$D" | tail -40; tail -c 3000 "$WLOG"; exit 0
