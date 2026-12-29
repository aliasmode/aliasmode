param([string]$from,[string]$out)
$t=[datetime]$from; $r=@{}
Get-WinEvent -ListLog * -ErrorAction SilentlyContinue | Where-Object RecordCount | ForEach-Object { $n=$_.LogName
  Get-WinEvent -FilterHashtable @{LogName=$n;StartTime=$t} -MaxEvents 3000 -ErrorAction SilentlyContinue | ForEach-Object { $k="$n|$($_.Id)|$($_.LevelDisplayName)"; if($r[$k]){ $r[$k][0]++ } else { $m="$($_.Message)"; $r[$k]=@(1,$m.Substring(0,[Math]::Min(500,$m.Length))) } } }
$r | ConvertTo-Json -Depth 4 | Set-Content $out -Encoding utf8; "events: $($r.Count) kinds"
