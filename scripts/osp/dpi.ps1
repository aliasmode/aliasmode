# dpi.ps1 <percent>: sets the display scale of this Windows computer at once, without a new sign-in, as the Settings app does. Only for throwaway runners.
param([int]$Percent)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public static class Dpi {
  [StructLayout(LayoutKind.Sequential)] public struct Header { public int type; public uint size; public uint low; public int high; public uint id; }
  [StructLayout(LayoutKind.Sequential)] public struct Get { public Header h; public int min; public int cur; public int max; }
  [StructLayout(LayoutKind.Sequential)] public struct Set { public Header h; public int rel; }
  [DllImport("user32.dll")] static extern int GetDisplayConfigBufferSizes(uint flags, out uint paths, out uint modes);
  [DllImport("user32.dll")] static extern int QueryDisplayConfig(uint flags, ref uint paths, byte[] path, ref uint modes, byte[] mode, IntPtr topology);
  [DllImport("user32.dll", EntryPoint = "DisplayConfigGetDeviceInfo")] static extern int GetInfo(ref Get g);
  [DllImport("user32.dll", EntryPoint = "DisplayConfigSetDeviceInfo")] static extern int SetInfo(ref Set s);
  [DllImport("user32.dll")] static extern IntPtr MonitorFromPoint(long point, uint flags);
  [DllImport("shcore.dll")] static extern int GetDpiForMonitor(IntPtr monitor, int type, out uint x, out uint y);
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr context);
  static readonly int[] Steps = { 100, 125, 150, 175, 200, 225, 250, 300, 350, 400, 450, 500 };
  static Header Source() {
    uint p, m; int e = GetDisplayConfigBufferSizes(2, out p, out m); if (e != 0) throw new Exception("sizes " + e);
    byte[] path = new byte[72 * p], mode = new byte[64 * m]; e = QueryDisplayConfig(2, ref p, path, ref m, mode, IntPtr.Zero); if (e != 0) throw new Exception("query " + e);
    Header h = new Header(); h.low = BitConverter.ToUInt32(path, 0); h.high = BitConverter.ToInt32(path, 4); h.id = BitConverter.ToUInt32(path, 8); return h;
  }
  static Get Read() { Get g = new Get(); g.h = Source(); g.h.type = -3; g.h.size = (uint)Marshal.SizeOf(typeof(Get)); int e = GetInfo(ref g); if (e != 0) throw new Exception("get " + e); return g; }
  public static string Change(int percent) {
    SetProcessDpiAwarenessContext((IntPtr)(-4)); Get g = Read(); string text = "steps " + g.min + " " + g.cur + " " + g.max + ", scale " + Steps[g.cur - g.min] + "%";
    Set s = new Set(); s.h = Source(); s.h.type = -4; s.h.size = (uint)Marshal.SizeOf(typeof(Set)); s.rel = Array.IndexOf(Steps, percent) + g.min; int e = SetInfo(ref s);
    System.Threading.Thread.Sleep(2500); uint x, y; GetDpiForMonitor(MonitorFromPoint(0, 1), 0, out x, out y); g = Read();
    return text + "; asked " + percent + "% (step " + s.rel + ", answer " + e + "); now " + Steps[g.cur - g.min] + "%, dpi " + x;
  }
}
'@
[Dpi]::Change($Percent)
