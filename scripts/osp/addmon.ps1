# addmon.ps1 <left> <top> <width> <height>: adds a virtual second monitor (Amyuni's signed driver) to this throwaway Windows runner and puts it at that place. Never on the build server.
param([int]$Left, [int]$Top, [int]$Width = 1920, [int]$Height = 1080)
$ErrorActionPreference = 'Stop'
$d = "$env:RUNNER_TEMP\idd"; New-Item -ItemType Directory -Force $d | Out-Null
if (-not (Test-Path "$d\usbmmidd_v2\deviceinstaller64.exe")) {
  curl.exe -fsSL --connect-timeout 10 --retry 12 --retry-all-errors -o "$d\idd.zip" https://www.amyuni.com/downloads/usbmmidd_v2.zip; Expand-Archive -Force "$d\idd.zip" $d
}
Push-Location "$d\usbmmidd_v2"; Get-AuthenticodeSignature .\*.cat | ForEach-Object { "signature " + $_.Status + " " + $_.SignerCertificate.Subject }
.\deviceinstaller64.exe install usbmmidd.inf usbmmidd 2>&1 | Out-String | Write-Host; .\deviceinstaller64.exe enableidd 1 2>&1 | Out-String | Write-Host; Pop-Location; Start-Sleep 4
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices; using System.Collections.Generic;
public static class Mon {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] public struct DD { public int cb; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string DeviceName; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string DeviceString; public int StateFlags; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string DeviceID; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string DeviceKey; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] public struct DM { [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string dmDeviceName; public short dmSpecVersion, dmDriverVersion, dmSize, dmDriverExtra; public int dmFields, dmPositionX, dmPositionY, dmDisplayOrientation, dmDisplayFixedOutput; public short dmColor, dmDuplex, dmYResolution, dmTTOption, dmCollate; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string dmFormName; public short dmLogPixels; public int dmBitsPerPel, dmPelsWidth, dmPelsHeight, dmDisplayFlags, dmDisplayFrequency, a, b, c, d, e, f, g, h; }
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool EnumDisplayDevices(string n, int i, ref DD d, int f);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool EnumDisplaySettings(string n, int m, ref DM d);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int ChangeDisplaySettingsEx(string n, ref DM d, IntPtr w, int f, IntPtr p);
  [DllImport("user32.dll", CharSet = CharSet.Unicode, EntryPoint = "ChangeDisplaySettingsEx")] static extern int Apply(string n, IntPtr d, IntPtr w, int f, IntPtr p);
  static DM Now(string n, int m) { var d = new DM(); d.dmSize = (short)Marshal.SizeOf(typeof(DM)); EnumDisplaySettings(n, m, ref d); return d; }
  public static List<string> Show() { var r = new List<string>(); for (int i = 0; ; i++) { var d = new DD(); d.cb = Marshal.SizeOf(d); if (!EnumDisplayDevices(null, i, ref d, 0)) break; var m = Now(d.DeviceName, -1); r.Add(d.DeviceName + " | " + d.DeviceString + " | flags " + d.StateFlags + " | " + m.dmPelsWidth + "x" + m.dmPelsHeight + " at " + m.dmPositionX + "," + m.dmPositionY + " " + m.dmDisplayFrequency + " Hz"); } return r; }
  public static string Place(string match, int x, int y, int w, int h) { for (int i = 0; ; i++) { var d = new DD(); d.cb = Marshal.SizeOf(d); if (!EnumDisplayDevices(null, i, ref d, 0)) return "no such adapter"; if (d.DeviceString.IndexOf(match, StringComparison.OrdinalIgnoreCase) < 0) continue;
      var sizes = new List<string>(); for (int k = 0; k < 200; k++) { var s = Now(d.DeviceName, k); if (s.dmPelsWidth == 0) break; sizes.Add(s.dmPelsWidth + "x" + s.dmPelsHeight); }
      var m = new DM(); m.dmSize = (short)Marshal.SizeOf(typeof(DM)); m.dmFields = 0x20 | 0x40000 | 0x80000 | 0x100000; m.dmPositionX = x; m.dmPositionY = y; m.dmBitsPerPel = 32; m.dmPelsWidth = w; m.dmPelsHeight = h; int a = ChangeDisplaySettingsEx(d.DeviceName, ref m, IntPtr.Zero, 0x10000001, IntPtr.Zero); int b = Apply(null, IntPtr.Zero, IntPtr.Zero, 0, IntPtr.Zero); return d.DeviceName + " placed " + a + " " + b + "; sizes " + string.Join(" ", new HashSet<string>(sizes)); } }
}
'@
'before:'; [Mon]::Show(); [Mon]::Place('mobile monitor', $Left, $Top, $Width, $Height); Start-Sleep 3
if (-not ([Mon]::Show() | Where-Object { $_ -match 'mobile monitor' -and $_ -match " at $Left,$Top" })) { DisplaySwitch.exe /extend; Start-Sleep 4; [Mon]::Place('mobile monitor', $Left, $Top, $Width, $Height); Start-Sleep 3 }
'after:'; [Mon]::Show()
if (-not ([Mon]::Show() | Where-Object { $_ -match 'mobile monitor' -and $_ -match " at $Left,$Top" })) { throw 'no second monitor at that place' }
Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Screen]::AllScreens | ForEach-Object { "screen " + $_.DeviceName + " primary " + $_.Primary + " bounds " + $_.Bounds + " work " + $_.WorkingArea }
