# stacks6.ps1 <part of the program path> <out file>: stacks of all threads of the browser's main process and its pages
param($part, $out)
$c = Get-ChildItem 'C:\Program Files (x86)\Windows Kits\10\Debuggers' -Recurse -Filter cdb.exe -ErrorAction SilentlyContinue | Sort-Object { if ($_.FullName -match 'arm64') { 0 } else { 1 } } | Select-Object -First 1
"debugger: $($c.FullName)" | Out-File $out -Encoding utf8
New-Item -ItemType Directory -Force C:\sym | Out-Null
"!sym quiet`r`n.effmach amd64`r`n~*kc 45`r`nq`r`n" | Out-File C:\sym\cmd.txt -Encoding ascii
$ps = Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -like "*$part*" -and ($_.CommandLine -match ' tab$' -or $_.CommandLine -match '-no-remote') } | Sort-Object { if ($_.CommandLine -match ' tab$') { 0 } else { 1 } }
foreach ($p in $ps) {
  "#### $($p.ProcessId) threads $($p.ThreadCount) processor $([int](($p.UserModeTime + $p.KernelModeTime) / 10000)) ms $($p.CommandLine.Substring([Math]::Max(0,$p.CommandLine.Length-60)))" | Out-File $out -Append -Encoding utf8
  if ($p.ThreadCount -lt 20) { continue }
  $j = Start-Job { param($exe,$id) & $exe -pv -p $id -y 'srv*C:\sym*https://symbols.mozilla.org/*https://msdl.microsoft.com/download/symbols' -cf C:\sym\cmd.txt 2>&1 } -ArgumentList $c.FullName,$p.ProcessId
  Wait-Job $j -Timeout 420 | Out-Null; Receive-Job $j | Where-Object { $_ -notmatch 'Repository|NatVis|Extensions Gallery|^\s*$|Nuget' } | Out-File $out -Append -Encoding utf8; Stop-Job $j; Remove-Job $j -Force
}
"sizes: $((Get-ChildItem C:\sym -Recurse -File | Sort-Object Length -Descending | Select-Object -First 4 | ForEach-Object { $_.Name + ' ' + [int]($_.Length/1MB) + ' MB' }) -join ', ')" | Out-File $out -Append -Encoding utf8
