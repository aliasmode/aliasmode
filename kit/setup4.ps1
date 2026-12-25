# Chromium 160 beside stock 160 on the rented GPU machine. go4.sh copies site4.tgz, probes4.tgz and vars4.ps1 first. Safe to run again.
$ErrorActionPreference='Stop'; $ProgressPreference='SilentlyContinue'; [Net.ServicePointManager]::SecurityProtocol='Tls12'
. C:\gputest\vars4.ps1
$r='C:\gputest'; $dl="$r\dl"; New-Item -ItemType Directory -Force $dl,"$r\out" | Out-Null
$gh='https://github.com/aliasmode'
$get=[ordered]@{
 "e160-$N.zip"="$gh/aliasmode-chromium/releases/download/gates-candidate-chromium-160-$N/aliasmode-chromium-160.0.8195.83-windows-x64.zip"
 "app160-$N.zip"="$gh/aliasmode/archive/$APP.zip"
 "repo160-$N.zip"="$gh/aliasmode-chromium/archive/$REPO.zip"
 'cft160.zip'='https://storage.googleapis.com/chrome-for-testing-public/160.0.8195.83/win64/chrome-win64.zip'
 "ff-$FFTAG.zip"="$gh/aliasmode-firefox/releases/download/$FFTAG/$FFZIP"
 "sf-$FFV.exe"="https://ftp.mozilla.org/pub/firefox/releases/$FFV/win64/en-US/Firefox%20Setup%20$FFV.exe"
 'c160i.exe'='https://dl.google.com/release2/chrome/adw332sppdjebm6drwvm3klcy6uq_160.0.8195.19/160.0.8195.19_chrome_installer_uncompressed.exe'
 '7z.msi'='https://github.com/ip7z/7zip/releases/download/25.01/7z2501-x64.msi'
 'bun.zip'='https://github.com/oven-sh/bun/releases/download/bun-v1.2.21/bun-windows-x64.zip'
 'node.zip'='https://nodejs.org/dist/v22.21.1/node-v22.21.1-win-x64.zip'
 'python.exe'='https://www.python.org/ftp/python/3.12.10/python-3.12.10-amd64.exe'
}
$jobs=$get.GetEnumerator() | % { Start-Job -ArgumentList $_.Value,"$dl\$($_.Key)" -ScriptBlock { param($u,$f) if(!(Test-Path $f)){ & curl.exe -sSfL --retry 3 -o "$f.tmp" $u; if($LASTEXITCODE){ "FAILED $u" } else { Move-Item "$f.tmp" $f } } } }
$jobs | Wait-Job | Receive-Job
if((Get-FileHash "$dl\e160-$N.zip" -Algorithm SHA256).Hash -ne $SHA){ throw 'wrong Chromium package' }
function Unpack($zip,$to){ if(!(Test-Path "$to\.ok")){ New-Item -ItemType Directory -Force $to | Out-Null; & tar.exe -xf $zip -C $to; if($LASTEXITCODE){ throw "unpack $zip" }; 'x' > "$to\.ok" } }
$u=@(@("$dl\e160-$N.zip","$r\e160-$N"),@("$dl\app160-$N.zip","$r\app160-$N"),@("$dl\repo160-$N.zip","$r\repo160-$N"),@("$dl\cft160.zip","$r\cft160"),@("$dl\ff-$FFTAG.zip","$r\ff-$FFTAG"))
if(!(Test-Path "$r\bun")){ $u+=,@("$dl\bun.zip","$r\bun") }; if(!(Test-Path "$r\node\node.exe")){ $u+=,@("$dl\node.zip","$r\node22") }
foreach($p in $u){ Unpack $p[0] $p[1] }
if(!(Test-Path "$r\7z\Files\7-Zip\7z.exe")){ Start-Process msiexec.exe -Wait -ArgumentList "/a $dl\7z.msi /qn TARGETDIR=$r\7z" }
$z="$r\7z\Files\7-Zip\7z.exe"
if(!(Test-Path "$r\c160\Chrome-bin\chrome.exe")){ New-Item -ItemType Directory -Force "$r\c160" | Out-Null; & $z x -y "-o$r\c160" "$dl\c160i.exe" | Out-Null; $a=Get-ChildItem "$r\c160" -Filter chrome*.7z | Select-Object -First 1; if($a){ & $z x -y "-o$r\c160" $a.FullName | Out-Null } }
if(!(Test-Path "$r\sf-$FFV\core\firefox.exe")){ & $z x -y "-o$r\sf-$FFV" "$dl\sf-$FFV.exe" | Out-Null; Remove-Item "$r\sf-$FFV\core\updater.exe" -ErrorAction SilentlyContinue }
if(!(Test-Path "$r\py\python.exe")){ Start-Process "$dl\python.exe" -Wait -ArgumentList "/quiet InstallAllUsers=0 TargetDir=$r\py Include_launcher=0 PrependPath=0 Include_test=0" }
New-Item -ItemType Directory -Force "$r\site4","$r\pr4" | Out-Null; & tar.exe -xzf "$dl\site4.tgz" -C "$r\site4"; if($LASTEXITCODE){ throw 'unpack site4' }; & tar.exe -xzf "$dl\probes4.tgz" -C "$r\pr4"; if($LASTEXITCODE){ throw 'unpack probes4' }
$bun=(Get-ChildItem "$r\bun" -Recurse -Filter bun.exe)[0].FullName; $ErrorActionPreference='Continue'
# A browser unpacked by hand needs this right for its network process (the installer sets it).
foreach($d in "$r\cft160","$r\c160"){ & icacls.exe $d /grant '*S-1-15-2-2:(OI)(CI)(RX)' /T /Q | Out-Null }
Set-Location (Get-ChildItem "$r\app160-$N" -Directory)[0].FullName; & $bun install --frozen-lockfile 2>&1 | Select-Object -Last 1
& "$r\py\python.exe" -m pip install -q --no-warn-script-location pytest playwright websocket-client pillow "$((Get-ChildItem "$r\repo160-$N" -Directory)[0].FullName)\python" 2>&1 | Select-Object -Last 2
"stock $((Get-Item "$r\c160\Chrome-bin\chrome.exe").VersionInfo.ProductVersion)  cft $((Get-ChildItem "$r\cft160" -Recurse -Filter chrome.exe)[0].VersionInfo.ProductVersion)"
"firefox $((Get-Item "$r\sf-$FFV\core\firefox.exe").VersionInfo.ProductVersion) and $((Get-ChildItem "$r\ff-$FFTAG" -Recurse -Filter aliasmode.exe)[0].VersionInfo.ProductVersion)"
"ours $((Get-ChildItem "$r\e160-$N" -Recurse -Filter chrome.exe)[0].FullName)"
Get-CimInstance Win32_VideoController | % { "$($_.Name) driver $($_.DriverVersion) $($_.CurrentHorizontalResolution)x$($_.CurrentVerticalResolution)" }
