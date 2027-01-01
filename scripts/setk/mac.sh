#!/bin/bash
# mac.sh <first|second> [font]: personal settings of a Mac, as a user changes them
sw_vers | tr '\n' ' '; echo
if [ "$1" = first ]; then
  defaults write -g AppleAccentColor -int 5; defaults write -g AppleHighlightColor -string "0.968627 0.831373 1.000000 Purple"; defaults write -g AppleAquaColorVariant -int 1
  defaults write -g AppleLocale -string de_CH; defaults write -g AppleLanguages -array de-CH ja-JP; defaults write -g AppleICUForce24HourTime -bool true; defaults write -g AppleICUDateFormatStrings -dict 1 "y/MM/dd" 2 "y/MM/dd" 3 "y MMM d" 4 "EEEE, y MMMM d"; defaults write -g AppleFirstWeekday -dict gregorian 4; defaults write -g AppleICUNumberSymbols -dict 0 "·" 1 "'" 10 "·" 17 "'"; defaults write -g AppleMetricUnits -bool false; defaults write -g AppleMeasurementUnits -string Inches
  defaults write -g AppleShowScrollBars -string Always; defaults write -g AppleKeyboardUIMode -int 3; defaults write -g com.apple.swipescrolldirection -bool false; defaults write -g com.apple.mouse.doubleClickThreshold -float 1.1; defaults write -g com.apple.scrollwheel.scaling -float 1.7; defaults write -g AppleScrollerPagingBehavior -bool true
  defaults write -g AppleFontSmoothing -int 3; defaults -currentHost write -g AppleFontSmoothing -int 3; defaults write -g CGFontRenderingFontSmoothingDisabled -bool NO; defaults write -g AppleAntiAliasingThreshold -int 18
  defaults write com.apple.dock orientation -string left; defaults write com.apple.dock tilesize -int 96; killall Dock
  mkdir -p ~/Library/Fonts; [ -n "$2" ] && cp "$2" ~/Library/Fonts/
else
  defaults write -g AppleLanguages -array zh-Hant-TW ur-PK ko-KR; defaults write -g AppleLocale -string zh_TW
  defaults write -g AppleInterfaceStyle -string Dark
  for k in reduceMotion reduceTransparency increaseContrast differentiateWithoutColor; do sudo defaults write com.apple.universalaccess $k -bool true 2>&1 | tail -1; defaults write com.apple.universalaccess $k -bool true 2>&1 | tail -1; done
  osascript -e 'tell application "System Events" to tell appearance preferences to set dark mode to true' 2>&1 | tail -1
fi
killall cfprefsd; sleep 3; defaults read -g | /usr/bin/grep -c . ; defaults read com.apple.universalaccess 2>&1 | tail -3
true
