# past.ps1 <out file> <start time>: what Windows' own download service did, and which programs looked up names by themselves
param($Out, $Since)
$t = [datetime]::Parse($Since); $r = @{ service = "$((Get-Service BITS).Status) $((Get-Service BITS).StartType)" }
$r.bits = @(Get-WinEvent -FilterHashtable @{ LogName = 'Microsoft-Windows-Bits-Client/Operational'; StartTime = $t } -ErrorAction SilentlyContinue | ForEach-Object { $e = [xml]$_.ToXml(); $d = @{ id = $_.Id; at = $_.TimeCreated.ToString('HH:mm:ss') }; foreach ($x in $e.Event.EventData.Data) { $d[$x.Name] = $x.'#text' }; $d })
$names = @{}; foreach ($p in Get-Process) { $names["$($p.Id)"] = $p.ProcessName }
$count = @{}; Get-WinEvent -FilterHashtable @{ LogName = 'Microsoft-Windows-DNS-Client/Operational'; StartTime = $t; Id = 3006 } -ErrorAction SilentlyContinue | ForEach-Object { $e = [xml]$_.ToXml(); $q = ($e.Event.EventData.Data | Where-Object { $_.Name -eq 'QueryName' }).'#text'; $k = "$($_.ProcessId) $($names["$($_.ProcessId)"]) $q"; $count[$k] = 1 + $count[$k] }
$r.dns = $count
$r | ConvertTo-Json -Depth 6 | Out-File -Encoding utf8 $Out
