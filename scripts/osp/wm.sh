#!/bin/bash
# wm.sh <gnome|kde> <out dir> [scale]: starts the desktop without a screen and runs wmgeo.ts for each browser. env CHROME FFSTOCK OURS FFOURS (a missing one is left out)
D=$1; O=$2; SC=${3:-1}; mkdir -p "$O"; export XDG_RUNTIME_DIR=/tmp/wmrun-$D-$SC HOME=/root LIBGL_ALWAYS_SOFTWARE=1; mkdir -p "$XDG_RUNTIME_DIR"; chmod 700 "$XDG_RUNTIME_DIR"
export XDG_SESSION_TYPE=wayland OUT="$O" WMSCALE=$SC; unset DISPLAY
if [ "$1" = gnome ]; then export XDG_CURRENT_DESKTOP=GNOME WAYLAND_DISPLAY=wl-gnome
  gsettings set org.gnome.mutter experimental-features "['scale-monitor-framebuffer']" 2>/dev/null
  (mutter --headless --wayland --no-x11 --virtual-monitor 1920x1080 --wayland-display wl-gnome > "$O/mutter.log" 2>&1 &)
else export XDG_CURRENT_DESKTOP=KDE WAYLAND_DISPLAY=wl-kde KDE_SESSION_VERSION=6
  (kwin_wayland --virtual --width 1920 --height 1080 --no-lockscreen --socket wl-kde > "$O/kwin.log" 2>&1 &)
fi
for i in $(seq 60); do [ -S "$XDG_RUNTIME_DIR/$WAYLAND_DISPLAY" ] && break; sleep 0.5; done; ls -la "$XDG_RUNTIME_DIR" | tail -n +2; sleep 2
[ "$1" = gnome ] && [ "$SC" != 1 ] && { gdctl show 2>&1 | head -20; gdctl set --logical-monitor --primary --scale "$SC" --monitor Meta-0 2>&1 | tail -3; sleep 1; }
[ "$1" = kde ] && [ "$SC" != 1 ] && { kscreen-doctor -o 2>&1 | head -5; kscreen-doctor "output.1.scale.$SC" 2>&1 | tail -2; sleep 2; }
[ "$1" = kde ] && T='export QT_QPA_PLATFORM=offscreen; for q in qdbus6 qdbus-qt6 qdbus; do command -v $q > /dev/null && { $q org.kde.kglobalaccel /component/kwin org.kde.kglobalaccel.Component.invokeShortcut "Window Quick Tile Left"; break; }; done'
run() { local n=$1 e=$2 p=$3; [ -n "$p" ] || return 0; echo "== $D $SC $n $4 $5x$6"; TILE="$T" timeout 110 bun scripts/osp/wmgeo.ts "$D-$SC-$n" "$e" "$p" "$4" "$5" "$6" 2>&1 | cut -c1-230; }
W=1920; H=1080; case $SC in 1.25) W=1536; H=864;; 1.5) W=1280; H=720;; 2) W=960; H=540;; esac
run ffstock firefox "$FFSTOCK" none $W $H; run crstock chromium "$CHROME" none $W $H
for c in linux windows macos; do run "ff-$c" firefox "$FFOURS" $c $W $H; run "cr-$c" chromium "$OURS" $c $W $H; done
if [ "$SC" = 1 ]; then for c in windows macos linux; do FIT=1 run "cr-$c-small" chromium "$OURS" $c 1366 768; run "ff-$c-small" firefox "$FFOURS" $c 1366 768; done; fi
# small windows of a page and of a video, and the app's own check for a graphics card
if [ "$SC" != 1.25 ] && [ -f scripts/osp/pip.ts ]; then
  while read -r n c p; do [ -n "$p" ] && [ "$p" != - ] || continue; echo "== $D $SC pip-$n $W x$H"; NOSIZE=1 timeout 80 bun scripts/osp/pip.ts "$D-$SC-pip-$n" "$p" "$c" $W $H 2>&1 | cut -c1-230; done <<X
st none ${CHROME:--}
li linux ${OURS:--}
wi windows ${OURS:--}
ma macos ${OURS:--}
X
  while read -r n c p; do [ -n "$p" ] && [ "$p" != - ] || continue; echo "== $D $SC ffpip-$n $W x$H"; timeout 110 bun scripts/osp/ffpip.ts "$D-$SC-ffpip-$n" "$p" "$c" $W $H 2>&1 | cut -c1-230; done <<X
st none ${FFSTOCK:--}
li linux ${FFOURS:--}
wi windows ${FFOURS:--}
ma macos ${FFOURS:--}
X
  echo "== $D $SC card check"; for k in "chromium $OURS" "firefox $FFOURS"; do env force_gl_vendor=Intel "force_gl_renderer=Mesa Intel(R) UHD Graphics 620 (KBL GT2)" timeout 60 bun scripts/osp/swprobe.ts "$PWD" $k 2>&1 | cut -c1-200; done
fi
pkill mutter; pkill kwin_wayland; sleep 1; true
