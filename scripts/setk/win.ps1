# win.ps1 <first|second>: personal settings of a Windows computer, as a user changes them
param([string]$part = 'first', [string]$icc = '', [string]$font = '')
$ErrorActionPreference = 'Continue'
Add-Type -TypeDefinition @"
using System; using System.Text; using System.Runtime.InteropServices;
[StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] public struct LF { public int h,w,e,o,wt; public byte i,u,s,cs,op,cp,q,pf; [MarshalAs(UnmanagedType.ByValTStr, SizeConst=32)] public string face; }
[StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] public struct NCM { public int cb,border,scrollW,scrollH,capW,capH; public LF cap; public int smW,smH; public LF sm; public int menuW,menuH; public LF menu, status, msg; public int pad; }
[StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] public struct DD { public int cb; [MarshalAs(UnmanagedType.ByValTStr, SizeConst=32)] public string name; [MarshalAs(UnmanagedType.ByValTStr, SizeConst=128)] public string str; public int flags; [MarshalAs(UnmanagedType.ByValTStr, SizeConst=128)] public string id; [MarshalAs(UnmanagedType.ByValTStr, SizeConst=128)] public string key; }
public class W {
 [DllImport("user32.dll", SetLastError=true, CharSet=CharSet.Unicode)] public static extern bool SystemParametersInfoW(uint a, uint p, IntPtr v, uint f);
 [DllImport("user32.dll", SetLastError=true, CharSet=CharSet.Unicode, EntryPoint="SystemParametersInfoW")] public static extern bool Ncm(uint a, uint p, ref NCM v, uint f);
 [DllImport("user32.dll", SetLastError=true, CharSet=CharSet.Unicode, EntryPoint="SystemParametersInfoW")] public static extern bool Icon(uint a, uint p, ref LF v, uint f);
 [DllImport("user32.dll")] public static extern bool SetSysColors(int n, int[] e, int[] c);
 [DllImport("user32.dll")] public static extern int GetSysColor(int n);
 [DllImport("user32.dll")] public static extern bool SetCaretBlinkTime(uint t);
 [DllImport("user32.dll")] public static extern bool SetDoubleClickTime(uint t);
 [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr SendMessageTimeoutW(IntPtr h, uint m, IntPtr w, string l, uint f, uint t, out IntPtr r);
 [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern bool EnumDisplayDevicesW(string d, uint n, ref DD x, uint f);
 [DllImport("user32.dll")] public static extern IntPtr GetDC(IntPtr h);
 [DllImport("gdi32.dll", CharSet=CharSet.Unicode)] public static extern bool GetICMProfileW(IntPtr dc, ref int n, StringBuilder s);
 [DllImport("gdi32.dll", CharSet=CharSet.Unicode)] public static extern int AddFontResourceW(string f);
 [DllImport("mscms.dll", SetLastError=true, CharSet=CharSet.Unicode)] public static extern bool InstallColorProfileW(string m, string p);
 [DllImport("mscms.dll", SetLastError=true, CharSet=CharSet.Unicode)] public static extern bool WcsAssociateColorProfileWithDevice(int scope, string p, string d);
 [DllImport("mscms.dll", SetLastError=true, CharSet=CharSet.Unicode)] public static extern bool WcsSetDefaultColorProfile(int scope, string d, int type, int sub, uint id, string p);
 [DllImport("mscms.dll", SetLastError=true, CharSet=CharSet.Unicode)] public static extern bool WcsSetUsePerUserProfiles(string d, uint cls, bool use);
}
"@
function MonitorProfile { $n = 260; $s = New-Object System.Text.StringBuilder 260; $r = [W]::GetICMProfileW([W]::GetDC([IntPtr]::Zero), [ref]$n, $s); "$r $s" }
function Say($k, $v) { Write-Output "$k = $v" }
Say 'monitor profile now' (MonitorProfile); Say 'highlight now' ('{0:x6}' -f [W]::GetSysColor(13)); Say 'version' ([Environment]::OSVersion.Version)
$P = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize'; New-Item $P -Force -ErrorAction SilentlyContinue | Out-Null
if ($part -eq 'first') {
  $k = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Accent'; New-Item $k -Force -ErrorAction SilentlyContinue | Out-Null
  $pal = [byte[]](0xF5,0xB5,0xD5,0xFF, 0xEE,0x8C,0xBE,0xFF, 0xE6,0x5A,0xA2,0xFF, 0xC2,0x1E,0x78,0xFF, 0x9A,0x10,0x5C,0xFF, 0x73,0x08,0x43,0xFF, 0x4A,0x02,0x2A,0xFF, 0x88,0x17,0x98,0x00)
  Set-ItemProperty $k AccentPalette $pal -Type Binary; Set-ItemProperty $k StartColorMenu ([int]0xFF5C109A) -Type DWord; Set-ItemProperty $k AccentColorMenu ([int]0xFF781EC2) -Type DWord
  $d = 'HKCU:\Software\Microsoft\Windows\DWM'; Set-ItemProperty $d AccentColor ([int]0xFF781EC2) -Type DWord; Set-ItemProperty $d ColorizationColor ([int]0xC4C21E78) -Type DWord; Set-ItemProperty $d ColorizationAfterglow ([int]0xC4C21E78) -Type DWord; Set-ItemProperty $d ColorPrevalence 1 -Type DWord; Set-ItemProperty $P ColorPrevalence 1 -Type DWord
  # Classic colours: selected text, its text, links, button face, window text of an old theme
  Say 'classic colours' ([W]::SetSysColors(3, @(13, 14, 26), @(0x781EC2, 0xEEFFFF, 0x781EC2)))
  # Formats of the region, changed by hand
  Set-Culture de-CH; $i = 'HKCU:\Control Panel\International'
  foreach ($x in @(@('sShortDate','yyyy/MM/dd'), @('sLongDate','dddd, d. MMMM yyyy'), @('sTimeFormat','HH.mm.ss'), @('sShortTime','HH.mm'), @('sDecimal','·'), @('sThousand',"'"), @('iFirstDayOfWeek','3'), @('sCurrency','CHF'), @('iMeasure','0'), @('sYearMonth','MMMM yyyy'))) { Set-ItemProperty $i $x[0] $x[1] }
  # Languages and keyboards
  try { Set-WinUserLanguageList -LanguageList de-CH,ja-JP -Force; Set-WinDefaultInputMethodOverride -InputTip '0807:00000807' } catch { Say 'languages' $_ }
  # Mouse, caret, scroll wheel, double click
  Say 'wheel' ([W]::SystemParametersInfoW(0x69, 7, [IntPtr]::Zero, 3)); Say 'wheel across' ([W]::SystemParametersInfoW(0x6D, 6, [IntPtr]::Zero, 3)); [W]::SetCaretBlinkTime(900) | Out-Null; [W]::SetDoubleClickTime(320) | Out-Null; [W]::SystemParametersInfoW(0x2007, 0, [IntPtr]4, 3) | Out-Null
  # ClearType tuner: more contrast, other order of the stripes
  Say 'text contrast' ([W]::SystemParametersInfoW(0x200D, 0, [IntPtr]1900, 3)); Say 'stripes' ([W]::SystemParametersInfoW(0x2013, 0, [IntPtr]0, 3))
  foreach ($n in 'DISPLAY1','DISPLAY2') { $a = "HKCU:\Software\Microsoft\Avalon.Graphics\$n"; New-Item $a -Force | Out-Null; Set-ItemProperty $a GammaLevel 1900 -Type DWord; Set-ItemProperty $a ClearTypeLevel 60 -Type DWord; Set-ItemProperty $a EnhancedContrastLevel 150 -Type DWord; Set-ItemProperty $a TextContrastLevel 4 -Type DWord; Set-ItemProperty $a PixelStructure 2 -Type DWord; Set-ItemProperty $a GrayscaleEnhancedContrastLevel 200 -Type DWord }
  # Fonts and scroll bar width of the desktop
  $m = New-Object NCM; $m.cb = [Runtime.InteropServices.Marshal]::SizeOf($m); if ([W]::Ncm(0x29, $m.cb, [ref]$m, 0)) { foreach ($f in 'cap','sm','menu','status','msg') { $l = $m.$f; $l.face = 'Verdana'; $l.h = -17; $m.$f = $l }; $m.scrollW = 31; $m.scrollH = 31; Say 'desktop fonts' ([W]::Ncm(0x2A, $m.cb, [ref]$m, 3)) } else { Say 'desktop fonts' 'no read' }
  $l = New-Object LF; if ([W]::Icon(0x1F, [Runtime.InteropServices.Marshal]::SizeOf($l), [ref]$l, 0)) { $l.face = 'Verdana'; $l.h = -19; Say 'icon font' ([W]::Icon(0x22, [Runtime.InteropServices.Marshal]::SizeOf($l), [ref]$l, 3)) }
  # A font of the user's own, and the monitor's colour profile
  if ($font) { $t = "$env:WINDIR\Fonts\Pacifico-Regular.ttf"; Copy-Item $font $t -Force; Set-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Fonts' 'Pacifico (TrueType)' 'Pacifico-Regular.ttf'; Say 'font' ([W]::AddFontResourceW($t)) }
  if ($icc) { Say 'profile file' ("$([W]::InstallColorProfileW([NullString]::Value, $icc)) error $([Runtime.InteropServices.Marshal]::GetLastWin32Error())"); $name = Split-Path $icc -Leaf; $a = New-Object DD; $a.cb = [Runtime.InteropServices.Marshal]::SizeOf($a); $n = 0
    while ([W]::EnumDisplayDevicesW([NullString]::Value, $n, [ref]$a, 0)) { $mo = New-Object DD; $mo.cb = [Runtime.InteropServices.Marshal]::SizeOf($mo); $j = 0; while ([W]::EnumDisplayDevicesW($a.name, $j, [ref]$mo, 0)) { foreach ($s in 1, 0) { [W]::WcsSetUsePerUserProfiles($mo.key, 0x6d6e7472, $s -eq 1) | Out-Null; [W]::WcsAssociateColorProfileWithDevice($s, $name, $mo.key) | Out-Null; Say "monitor $($a.name) $($mo.str) scope $s" ([W]::WcsSetDefaultColorProfile($s, $mo.key, 0, 4, 0, $name)) }; $mo.cb = [Runtime.InteropServices.Marshal]::SizeOf($mo); $j++ }; $a.cb = [Runtime.InteropServices.Marshal]::SizeOf($a); $n++ } }
} else {
  # A Japanese computer: region, languages
  Set-Culture ja-JP; try { Set-WinUserLanguageList -LanguageList ja-JP,ko-KR -Force } catch { Say 'languages' $_ }; try { Set-WinHomeLocation -GeoId 122 } catch { Say 'home' $_ }
  # Dark windows, no transparency, no animations, larger text
  Set-ItemProperty $P AppsUseLightTheme 0 -Type DWord; Set-ItemProperty $P SystemUsesLightTheme 0 -Type DWord; Set-ItemProperty $P EnableTransparency 0 -Type DWord
  Say 'animations' ([W]::SystemParametersInfoW(0x1043, 0, [IntPtr]::Zero, 3)); [W]::SystemParametersInfoW(0x1003, 0, [IntPtr]::Zero, 3) | Out-Null
  New-Item 'HKCU:\Software\Microsoft\Accessibility' -Force | Out-Null; Set-ItemProperty 'HKCU:\Software\Microsoft\Accessibility' TextScaleFactor 130 -Type DWord; Set-ItemProperty 'HKCU:\Control Panel\Accessibility' DynamicScrollbars 0 -Type DWord
}
$r = [IntPtr]::Zero; foreach ($s in 'ImmersiveColorSet','intl','WindowsThemeElement','Policy') { [W]::SendMessageTimeoutW([IntPtr]0xffff, 0x1A, [IntPtr]::Zero, $s, 2, 3000, [ref]$r) | Out-Null }
[W]::SendMessageTimeoutW([IntPtr]0xffff, 0x1D, [IntPtr]::Zero, $null, 2, 3000, [ref]$r) | Out-Null
Start-Sleep 3; Say 'monitor profile then' (MonitorProfile); Say 'highlight then' ('{0:x6}' -f [W]::GetSysColor(13)); Say 'culture' ((Get-Culture).Name)
