$ErrorActionPreference='Stop'
Add-Type -TypeDefinition @"
using System; using System.Runtime.InteropServices;
public static class CrtM {
  [DllImport("ucrtbase.dll", CallingConvention = CallingConvention.Cdecl)] public static extern double fmod(double a, double b);
  [DllImport("ucrtbase.dll", CallingConvention = CallingConvention.Cdecl)] public static extern float fmodf(float a, float b);
  public static string Hex(double v) { return BitConverter.DoubleToInt64Bits(v).ToString("x16").Substring(0, 8); }
}
"@
$I=[double]::PositiveInfinity; $N=[double]::NaN; $P=[BitConverter]::Int64BitsToDouble(0x7ff8000000000000)
$pairs=@(@($I,2),@(-$I,2),@($I,3.5),@(-$I,-3),@($I,-2),@(1.5,$P),@($P,2),@($I,$I),@(-$I,$I),@($I,$P),@(1,0),@(-1,0),@(1.5,0),@($I,0),@(-$I,0),@(0,0))
$v=(Get-Item "$env:SystemRoot\System32\ucrtbase.dll").VersionInfo.ProductVersion
"fmod $v $env:PROCESSOR_ARCHITECTURE " + (($pairs | ForEach-Object { [CrtM]::Hex([CrtM]::fmod([double]$_[0],[double]$_[1])) }) -join ' ')
