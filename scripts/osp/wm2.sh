#!/bin/bash
# wm2.sh <gnome|kde> <out dir>: the desktop with TWO monitors of 1920x1080; mon2.ts for each browser, the desktop itself moves the window. env CHROME FFSTOCK OURS FFOURS
D=$1; O=$2; mkdir -p "$O"; export XDG_RUNTIME_DIR=/tmp/wmrun-$D-two HOME=/root LIBGL_ALWAYS_SOFTWARE=1; mkdir -p "$XDG_RUNTIME_DIR"; chmod 700 "$XDG_RUNTIME_DIR"
export XDG_SESSION_TYPE=wayland OUT="$O" X2=1920; unset DISPLAY
if [ "$D" = gnome ]; then export XDG_CURRENT_DESKTOP=GNOME WAYLAND_DISPLAY=wl-gnome
  (mutter --headless --wayland --no-x11 --virtual-monitor 1920x1080 --virtual-monitor 1920x1080 --wayland-display wl-gnome > "$O/mutter2.log" 2>&1 &)
else export XDG_CURRENT_DESKTOP=KDE WAYLAND_DISPLAY=wl-kde KDE_SESSION_VERSION=6
  (kwin_wayland --virtual --width 1920 --height 1080 --output-count 2 --no-lockscreen --socket wl-kde > "$O/kwin2.log" 2>&1 &)
fi
for i in $(seq 60); do [ -S "$XDG_RUNTIME_DIR/$WAYLAND_DISPLAY" ] && break; sleep 0.5; done; sleep 2
if [ "$D" = gnome ]; then gdctl show 2>&1 | head -30; mkfifo "$XDG_RUNTIME_DIR/keys"; (python3 scripts/osp/deskkeys.py "$XDG_RUNTIME_DIR/keys" > "$O/deskkeys.log" 2>&1 &); sleep 2; cat "$O/deskkeys.log"
  export DESK2="timeout 5 bash -c 'echo right > $XDG_RUNTIME_DIR/keys'" DESK1="timeout 5 bash -c 'echo left > $XDG_RUNTIME_DIR/keys'"
else kscreen-doctor -o 2>&1 | head -12; T='export QT_QPA_PLATFORM=offscreen; for q in qdbus6 qdbus-qt6 qdbus; do command -v $q > /dev/null && { $q org.kde.kglobalaccel /component/kwin org.kde.kglobalaccel.Component.invokeShortcut'
  export DESK2="$T 'Window to Next Screen'; break; }; done" DESK1="$T 'Window to Previous Screen'; break; }; done"; fi
run() { local n=$1 e=$2 p=$3; [ -n "$p" ] || return 0; echo "== $D two $n $4 $5x$6"; MORE=$([ $e = chromium ] && echo --ozone-platform=wayland) POPJS=1 ONLYPOP="pop here,pop no place" timeout 110 bun scripts/osp/mon2.ts "$D-two-$n" "$e" "$p" "$4" "$5" "$6" 2>&1 | cut -c1-230; }
run crstock chromium "$CHROME" none 1920 1080; run ffstock firefox "$FFSTOCK" none 1920 1080
for c in linux windows macos; do run "cr-$c" chromium "$OURS" $c 1920 1080; run "ff-$c" firefox "$FFOURS" $c 1920 1080; done
run cr-small chromium "$OURS" windows 1366 768; run ff-small firefox "$FFOURS" windows 1366 768
[ "$D" = gnome ] && { timeout 5 bash -c "echo quit > $XDG_RUNTIME_DIR/keys"; cat "$O/deskkeys.log" | tail -n 20; }
pkill mutter; pkill kwin_wayland; sleep 1; true
