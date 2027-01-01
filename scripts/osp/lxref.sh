#!/bin/bash
# lxref.sh <out dir> <page,page…>: normal Firefox as on an Ubuntu computer: with the fonts of our Linux pack (p1 p2), then with Ubuntu's own packages and theme (u1 u2)
set +e; set +m; D=$1; L=$2; mkdir -p "$D"; export PROBES=$L PROBELIMIT=60000; n=$(echo ${L//,/ } | wc -w); export LATE=$((n * 45000 + 90000))
(Xvfb :99 -screen 0 1920x1080x24 -nolisten tcp > /dev/null 2>&1 &); sleep 2; export DISPLAY=:99; (openbox > /dev/null 2>&1 &); sleep 1
P=$RUNNER_TEMP/lp; mkdir -p $P ~/.config/gtk-3.0; unzip -q -o $RUNNER_TEMP/packs-served/aliasmode-fonts-linux-2.zip -d $P; find $P -type f | wc -l
cat > $RUNNER_TEMP/pack.conf <<S
<?xml version="1.0"?><!DOCTYPE fontconfig SYSTEM "urn:fontconfig:fonts.dtd"><fontconfig><dir>$P</dir><include ignore_missing="yes">/etc/fonts/conf.d</include><cachedir>$RUNNER_TEMP/fccache</cachedir></fontconfig>
S
g() { printf '[Settings]\ngtk-font-name=%s\ngtk-theme-name=%s\n' "$1" "$2" > ~/.config/gtk-3.0/settings.ini; }
f() { bun scripts/fflook/fflook.ts "$D/f-stock-$1.json" "$FFSTOCK" stock > "$D/f-stock-$1.log" 2>&1; echo "$1 $(wc -c < "$D/f-stock-$1.json") $(date +%T)"; }
unset FONTCONFIG_FILE; g "Ubuntu Sans 11" Yaru; fc-cache -f; fc-list | wc -l; for x in sans-serif serif monospace system-ui Arial Helvetica "Times New Roman" Ubuntu; do fc-match "$x"; done > "$D/match-ubuntu.txt"; fc-list : family | sort -u > "$D/families.txt"; f u1 & f u2 & wait; cat "$D"/match-*.txt; exit 0
