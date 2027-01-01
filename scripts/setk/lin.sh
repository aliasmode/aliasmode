# . lin.sh <first|second> [font]: personal settings of a Linux computer (to be sourced: it also sets the variables of the session)
mkdir -p ~/.config/gtk-3.0 ~/.config/gtk-4.0 ~/.config/fontconfig ~/.fonts; unset LC_ALL
if [ "$1" = first ]; then
  sudo locale-gen ru_RU.UTF-8 de_CH.UTF-8 zh_CN.UTF-8 > /dev/null 2>&1; export LANG=ru_RU.UTF-8 LANGUAGE=ru:de LC_TIME=de_CH.UTF-8 LC_NUMERIC=ru_RU.UTF-8 LC_MONETARY=de_CH.UTF-8 LC_PAPER=de_CH.UTF-8 LC_MEASUREMENT=de_CH.UTF-8
  cat > ~/.config/gtk-3.0/settings.ini <<'S'
[Settings]
gtk-font-name=DejaVu Serif Bold 15
gtk-theme-name=HighContrast
gtk-overlay-scrolling=0
gtk-primary-button-warps-slider=0
gtk-cursor-blink=0
gtk-cursor-blink-time=3000
gtk-double-click-time=250
gtk-dnd-drag-threshold=20
gtk-long-press-time=1500
gtk-xft-dpi=122880
gtk-xft-antialias=1
gtk-xft-hinting=1
gtk-xft-hintstyle=hintfull
gtk-xft-rgba=bgr
S
  cat > ~/.config/fontconfig/fonts.conf <<'S'
<?xml version="1.0"?><!DOCTYPE fontconfig SYSTEM "fonts.dtd"><fontconfig>
<alias binding="strong"><family>sans-serif</family><prefer><family>Pacifico</family></prefer></alias><alias binding="strong"><family>system-ui</family><prefer><family>Pacifico</family></prefer></alias><alias binding="strong"><family>serif</family><prefer><family>DejaVu Sans Mono</family></prefer></alias>
<match target="font"><edit name="rgba" mode="assign"><const>bgr</const></edit><edit name="hintstyle" mode="assign"><const>hintfull</const></edit><edit name="lcdfilter" mode="assign"><const>lcdlegacy</const></edit></match>
</fontconfig>
S
  [ -n "$2" ] && cp "$2" ~/.fonts/; fc-cache -f > /dev/null 2>&1; printf 'Xft.dpi: 120\nXft.rgba: bgr\nXft.hintstyle: hintfull\n' | xrdb -merge 2>&1
else
  export LANG=zh_CN.UTF-8 LANGUAGE=zh_CN LC_TIME=zh_CN.UTF-8 LC_NUMERIC=zh_CN.UTF-8 LC_MONETARY=zh_CN.UTF-8 LC_PAPER=zh_CN.UTF-8 LC_MEASUREMENT=zh_CN.UTF-8
  sed -i -E 's/^gtk-theme-name=.*/gtk-theme-name=Adwaita/; s/^gtk-xft-dpi=.*/gtk-xft-dpi=98304/' ~/.config/gtk-3.0/settings.ini; printf 'gtk-application-prefer-dark-theme=1\ngtk-enable-animations=0\n' >> ~/.config/gtk-3.0/settings.ini
  printf 'Xft.dpi: 96\n' | xrdb -merge 2>&1
fi
cp ~/.config/gtk-3.0/settings.ini ~/.config/gtk-4.0/settings.ini; locale 2>&1 | head -3; fc-match sans-serif; fc-match system-ui
