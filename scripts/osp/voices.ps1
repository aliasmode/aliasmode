# voices.ps1 <out dir> <chrome>: speech voices of Windows per language, as the registry has them and as stock Chrome lists them
param([string]$out, [string]$chrome)
$ErrorActionPreference = 'Continue'; $ProgressPreference = 'SilentlyContinue'
Get-ComputerInfo -Property OsName, OsVersion, OsBuildNumber, OsLanguage | Out-File "$out\os.txt" -Encoding utf8
function Tokens($file) {
  foreach ($r in 'HKLM:\SOFTWARE\Microsoft\Speech_OneCore\Voices', 'HKLM:\SOFTWARE\Microsoft\Speech\Voices') {
    "== $r default=$((Get-ItemProperty $r -ErrorAction SilentlyContinue).DefaultTokenId)"
    Get-ChildItem "$r\Tokens" -ErrorAction SilentlyContinue | ForEach-Object { $a = Get-ItemProperty "$($_.PSPath)\Attributes"; "$($_.PSChildName)|$($_.GetValue(''))|$($a.Language)|$($a.Gender)|$($a.Name)|$($a.SharedPronunciation)" }
  }
  "== user"; foreach ($r in 'HKCU:\Software\Microsoft\Speech_OneCore\Voices', 'HKCU:\Software\Microsoft\Speech\Voices') { "$r $((Get-ItemProperty $r -ErrorAction SilentlyContinue).DefaultTokenId)" }
}
function Chrome($name) {
  $env:PROBE = './voices1.js'; $p = Start-Process node -ArgumentList 'scripts/osp/p.mjs', "`"$chrome`"" -RedirectStandardOutput "$out\$name.json" -RedirectStandardError "$out\$name.err" -PassThru -NoNewWindow
  if (-not $p.WaitForExit(40000)) { $p.Kill() }; Get-Process chrome -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue; Start-Sleep 1
}
Tokens | Out-File "$out\tokens-before.txt" -Encoding utf8; Chrome 'chrome-before'
$caps = Get-WindowsCapability -Online -Name 'Language.TextToSpeech*'; $caps | Select-Object Name, State | Format-Table -AutoSize | Out-String -Width 200 | Out-File "$out\caps.txt" -Encoding utf8
$jobs = $caps | Where-Object State -ne 'Installed'; $t = Get-Date
foreach ($c in $jobs) { if (((Get-Date) - $t).TotalMinutes -gt 35) { "stopped at $($c.Name)"; break }; $s = Get-Date; try { $null = Add-WindowsCapability -Online -Name $c.Name -ErrorAction Stop; "$($c.Name) ok $([int]((Get-Date) - $s).TotalSeconds)" } catch { "$($c.Name) $($_.Exception.Message)" } }
Tokens | Out-File "$out\tokens-after.txt" -Encoding utf8; Chrome 'chrome-after'
# The default voice for each language of the user: no stored default, the user's language list and culture set to it
$langs = Get-ChildItem 'HKLM:\SOFTWARE\Microsoft\Speech_OneCore\Voices\Tokens' | ForEach-Object { ((Get-ItemProperty "$($_.PSPath)\Attributes").Language -split ';')[0] } | Sort-Object -Unique
foreach ($l in $langs) {
  $tag = [System.Globalization.CultureInfo]::GetCultureInfo([Convert]::ToInt32($l, 16)).Name
  Remove-ItemProperty 'HKCU:\Software\Microsoft\Speech_OneCore\Voices' -Name DefaultTokenId -ErrorAction SilentlyContinue
  try { Set-WinUserLanguageList $tag -Force -ErrorAction Stop; Set-WinUILanguageOverride -Language $tag; Set-Culture $tag } catch { "$tag $($_.Exception.Message)" }
  Chrome "chrome-$tag"; "$tag default $((Get-ItemProperty 'HKCU:\Software\Microsoft\Speech_OneCore\Voices' -ErrorAction SilentlyContinue).DefaultTokenId)"
}
