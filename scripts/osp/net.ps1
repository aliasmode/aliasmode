# net.ps1 <trace> <start time> <out file>: each program's own connections (12, 28), UDP packets (42, 58) and name lookups
param($Etl, $Since, $Out)
$t = [datetime]::Parse($Since); $names = @{}; foreach ($p in Get-Process) { $names["$($p.Id)"] = $p.ProcessName }
function Fields($e) { $d = @{}; ([xml]$e.ToXml()).Event.EventData.Data | ForEach-Object { if ($_.Name) { $d[$_.Name] = $_.'#text' } }; $d }
Get-WinEvent -FilterHashtable @{ Path = $Etl; ProviderName = 'Microsoft-Windows-Kernel-Process'; Id = 1 } -Oldest -ErrorAction SilentlyContinue | ForEach-Object { $d = Fields $_; $names["$([int]$d.ProcessID)"] = (Split-Path $d.ImageName -Leaf) }
$rows = @{}
foreach ($id in 12, 28, 42, 58) { Get-WinEvent -FilterHashtable @{ Path = $Etl; ProviderName = 'Microsoft-Windows-Kernel-Network'; Id = $id } -Oldest -ErrorAction SilentlyContinue | ForEach-Object { $d = Fields $_; $k = "$id|$($d.PID)|$($names["$([int]$d.PID)"])|$($d.daddr)|$($d.dport)"; if ($rows[$k]) { $rows[$k].n++ } else { $rows[$k] = @{ n = 1; at = $_.TimeCreated.ToUniversalTime().ToString('HH:mm:ss') } } } }
$dns = @{}
Get-WinEvent -FilterHashtable @{ LogName = 'Microsoft-Windows-DNS-Client/Operational'; StartTime = $t; Id = 3006 } -ErrorAction SilentlyContinue | ForEach-Object { $d = Fields $_; $k = "$($_.ProcessId)|$($names["$($_.ProcessId)"])|$($d.QueryName)"; if ($dns[$k]) { $dns[$k].n++ } else { $dns[$k] = @{ n = 1; at = $_.TimeCreated.ToUniversalTime().ToString('HH:mm:ss') } } }
@{ net = $rows; dns = $dns } | ConvertTo-Json -Depth 6 | Out-File -Encoding utf8 $Out
