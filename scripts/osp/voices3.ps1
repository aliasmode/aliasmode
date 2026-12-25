# voices3.ps1 <out dir> <chrome> <firefox> <languages, comma separated | defaults>
# languages: installs the speech packs and writes the tokens and the lists of stock Chrome and Firefox
# defaults: the default voice Windows picks for each display language
param([string]$out, [string]$chrome, [string]$firefox, [string]$what)
$ErrorActionPreference = 'Continue'; $ProgressPreference = 'SilentlyContinue'; $one = 'HKLM:\SOFTWARE\Microsoft\Speech_OneCore\Voices'; $old = 'HKLM:\SOFTWARE\Microsoft\Speech\Voices'
function Tokens { foreach ($r in $one, $old) { "== $r"; Get-ChildItem "$r\Tokens" -ErrorAction SilentlyContinue | ForEach-Object { $a = Get-ItemProperty "$($_.PSPath)\Attributes"; "$($_.PSChildName)|$($_.GetValue(''))|$($a.Language)|$($a.Gender)|$($a.Name)" } } }
function Run($name, $probe, $exe) {
  $p = Start-Process node -ArgumentList $probe, "`"$exe`"", $(if ($probe -like '*ffpage*') { 'voices' } else { '' }) -RedirectStandardOutput "$out\$name.json" -RedirectStandardError "$out\$name.err" -PassThru -NoNewWindow
  if (-not $p.WaitForExit(60000)) { $p.Kill() }; Get-Process chrome, firefox -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue; Start-Sleep 1
}
function Both($name) { $env:PROBE = './voices1.js'; Run "chrome-$name" 'scripts/osp/p.mjs' $chrome; Run "firefox-$name" 'scripts/osp/ffpage.mjs' $firefox }
Set-Content "$out\def.ps1" -Encoding utf8 -Value @'
Add-Type -Namespace W -Name K -MemberDefinition '[DllImport("kernel32.dll")] public static extern ushort GetUserDefaultUILanguage(); [DllImport("kernel32.dll")] public static extern ushort GetSystemDefaultUILanguage(); [DllImport("kernel32.dll")] public static extern ushort GetUserDefaultLangID();'
$r = "ui=$('{0:x}' -f [W.K]::GetUserDefaultUILanguage()) sys=$('{0:x}' -f [W.K]::GetSystemDefaultUILanguage()) loc=$('{0:x}' -f [W.K]::GetUserDefaultLangID())"
foreach ($id in 'HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Speech_OneCore\Voices', 'HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Speech\Voices') { $c = New-Object -ComObject SAPI.SpObjectTokenCategory; $c.SetId($id, $false); $r += " | $(($c.Default -split '\\')[-1])"; $r += " [" + ((@($c.EnumerateTokens()) | ForEach-Object { ($_.Id -split '\\')[-1] -replace 'MSTTS_V110_', '' -replace 'TTS_MS_', '' }) -join ' ') + "]" }
$r
'@
function Default($name) {
  foreach ($h in 'Speech_OneCore', 'Speech') { Remove-ItemProperty "HKCU:\Software\Microsoft\$h\Voices" -Name DefaultTokenId -ErrorAction SilentlyContinue }
  "$name $(powershell -NoProfile -ExecutionPolicy Bypass -File "$out\def.ps1")"
}
if ($what -ne 'defaults') {
  Tokens | Out-File "$out\tokens-before.txt" -Encoding utf8; $t = Get-Date
  foreach ($l in $what -split ',') {
    if (((Get-Date) - $t).TotalMinutes -gt 42) { "stopped at $l"; break }; $s = Get-Date
    try { $null = Add-WindowsCapability -Online -Name "Language.TextToSpeech~~~$l~0.0.1.0" -ErrorAction Stop; "$l ok $([int]((Get-Date) - $s).TotalSeconds)" } catch { "$l $($_.Exception.Message)" }
    Tokens | Out-File "$out\tokens-after.txt" -Encoding utf8
  }
  Both 'after'; exit 0
}
"before: $(Default 'en-US')"
# 1. Display language by the registry alone
$ui = 'HKLM:\SYSTEM\CurrentControlSet\Control\MUI\UILanguages'; Get-ChildItem $ui | ForEach-Object { "$($_.PSChildName): $(($_.GetValueNames() | ForEach-Object { $_ }) -join ',')" }
$t = Get-Date; $done = @('en-US')
foreach ($l in 'de-DE', 'en-GB', 'it-IT', 'fr-FR', 'es-MX', 'zh-CN', 'pl-PL', 'pt-BR', 'ja-JP', 'es-ES', 'en-AU', 'en-IN', 'en-CA', 'zh-TW') {
  if (((Get-Date) - $t).TotalMinutes -gt 45) { "stopped at $l"; break }
  $s = Get-Date; try { $null = Add-WindowsCapability -Online -Name "Language.TextToSpeech~~~$l~0.0.1.0" -ErrorAction Stop; "$l pack $([int]((Get-Date) - $s).TotalSeconds) s"; $done += $l } catch { "$l $($_.Exception.Message)"; continue }
  if (-not (Test-Path "$ui\$l")) { Copy-Item "$ui\en-US" "$ui\$l" -Recurse; Set-ItemProperty "$ui\$l" -Name LCID -Value ([System.Globalization.CultureInfo]::GetCultureInfo($l).LCID) -Type DWord }
  Set-ItemProperty 'HKCU:\Control Panel\Desktop' -Name PreferredUILanguages -Value @($l, 'en-US') -Type MultiString; Default "registry $l"
}
# 2. The same with the user's region set too, for all of them
foreach ($l in $done) { Set-ItemProperty 'HKCU:\Control Panel\Desktop' -Name PreferredUILanguages -Value @($l, 'en-US') -Type MultiString; Set-Culture $l; Default "registry+region $l" }
Set-ItemProperty 'HKCU:\Control Panel\Desktop' -Name PreferredUILanguages -Value @('de-DE', 'en-US') -Type MultiString; Default 'then'; Both 'german'
# 3. A real language pack
$s = Get-Date; try { Install-Language de-DE -ErrorAction Stop | Out-String; "Install-Language $([int]((Get-Date) - $s).TotalSeconds) s" } catch { "Install-Language $($_.Exception.Message)" }
Default 'after Install-Language'; Both 'german-pack'
