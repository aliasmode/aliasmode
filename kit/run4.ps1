# run4.ps1 [shader|checkers|cards|probes|random|gates|tests|all]: Chromium 160 against stock 160 on the signed-in desktop of the GPU machine
param($what='all')
. C:\gputest\vars4.ps1
$r='C:\gputest'; $ErrorActionPreference='Continue'; $ProgressPreference='SilentlyContinue'
$env:GOOGLE_API_KEY='no'; $env:GOOGLE_DEFAULT_CLIENT_ID='no'; $env:GOOGLE_DEFAULT_CLIENT_SECRET='no'
$bun=(Get-ChildItem "$r\bun" -Recurse -Filter bun.exe)[0].FullName; $node=if(Test-Path "$r\node\node.exe"){"$r\node"}else{(Get-ChildItem "$r\node22" -Recurse -Filter node.exe)[0].DirectoryName}
$app=(Get-ChildItem "$r\app160-$N" -Directory)[0].FullName; $repo=(Get-ChildItem "$r\repo160-$N" -Directory)[0].FullName
$eng=(Get-ChildItem "$r\e160-$N" -Recurse -Filter chrome.exe)[0].DirectoryName; $cft=(Get-ChildItem "$r\cft160" -Recurse -Filter chrome.exe)[0].FullName
$env:CHROME_BIN="$r\c160\Chrome-bin\chrome.exe"; $env:PATH="$node;$(Split-Path $bun);$env:PATH"
$ai=@('--enable-features=CertificateTransparencyAskBeforeEnabling,OnDeviceAiDefaultEnabled,OnDeviceModelPerformanceParams:compatible_on_device_performance_classes/none','--disable-features=DeviceBoundSessions,EnableBoundSessionCredentials,OnDeviceModelCpuBackend')
if($what -in 'shader','all'){                         # first and alone: does the card's driver keep compiled shaders for every program (then a page sees what another profile drew), and does the mark of patch 0304 end that?
 foreach($a in '7301 0','7301 0','7301 11','7301 11','7301 12','7301 12',"7302 0 0 $r\dx\own",'7302 0'){ & cmd /c "$r\dx\dxsalt.exe $a 2>&1" }
 $o="$r\out\shader"; New-Item -ItemType Directory -Force $o,"$app\scripts\fflook" | Out-Null; $env:ONCE='1'; $env:SANDBOX='1'; $env:PROBE='./shc.js'; $env:PROBES='shc'
 $t=[IO.File]::ReadAllText("$r\dx\shc.js").Replace('return { seenLink','await new Promise(r => setTimeout(r, 3000)); return { seenLink'); $e="$eng\chrome.exe"; $ff=(Get-ChildItem "$r\ff-$FFTAG" -Recurse -Filter aliasmode.exe)[0].FullName; Copy-Item "$r\look\fflook.ts" "$app\scripts\fflook\"; Copy-Item "$r\look\auditx.ts" "$app\scripts\engine-audit\"
 $w1=@('--fingerprint=4242','--fingerprint-platform=windows')+$ai; $w2=@('--fingerprint=4343','--fingerprint-platform=windows')+$ai
 foreach($q in @(@('stock-1',7104,@($cft)),@('stock-2',7104,@($cft)),@('plain-1',7105,@($e)+$w1),@('plain-2',7105,@($e)+$w2),@('mark-1',7106,@($e)+$w1+'--aliasmode-shader-cache=aliasmode-a'),@('mark-2',7106,@($e)+$w2+'--aliasmode-shader-cache=aliasmode-b'),@('mark-1b',7106,@($e)+$w1+'--aliasmode-shader-cache=aliasmode-a'),@('firefox-1',7107),@('firefox-2',7107))){
  $x=$t.Replace('KEY = 7102',"KEY = $($q[1])"); [IO.File]::WriteAllText("$r\pr4\probes\shc.js",$x); [IO.File]::WriteAllText("$app\scripts\fflook\shc.js",$x); $n1=$q[0]
  if($q[2]){ $c=Start-Process "$node\node.exe" -WindowStyle Hidden -PassThru -ArgumentList (@("$r\pr4\probes\p.mjs")+$q[2] | % { '"'+$_+'"' }) -RedirectStandardOutput "$o\$n1.json" -RedirectStandardError "$o\$n1.err" }
  else { $c=Start-Process $bun -WorkingDirectory $app -WindowStyle Hidden -PassThru -ArgumentList "scripts/fflook/fflook.ts `"$o\$n1.json`" `"$ff`" windows" -RedirectStandardOutput "$o\$n1.log" -RedirectStandardError "$o\$n1.err" }
  if(!$c.WaitForExit(90000)){ & taskkill.exe /T /F /PID $c.Id | Out-Null; "timeout $n1" }
  "${n1}: "+(([string](Get-Content "$o\$n1.json" -Raw)) -replace '\s+',' ') }
 'plain-2, stock-2 or firefox-2 with "seen" shorter than "fresh" = a link; mark-2 with "seen" as long as "fresh" and mark-1b shorter = the repair works'
}
if($what -in 'checkers','all'){                       # alone on the desktop: it uses the keyboard and the mouse
 $env:CR="$eng\chrome.exe"; $env:FF=(Get-ChildItem "$r\ff-$FFTAG" -Recurse -Filter aliasmode.exe)[0].FullName; $env:SC=$env:CHROME_BIN; $env:SF="$r\sf-$FFV\core\firefox.exe"
 $env:SOFT=if((Get-CimInstance Win32_VideoController | % Name) -match 'NVIDIA|AMD|Radeon|Intel'){''}else{'1'}
 Set-Location $app; & $bun "$r\look\jobs.ts" ($app -replace '\\','/') "$r\out\jobs.json"; & "$r\py\python.exe" "$r\look\checkers.py" "$r\out\jobs.json" "$r\out\look" 3
}
if($what -in 'cards','all'){                          # new profiles of this computer take only cards of its generation; what does each claimed generation cost at the page that calculates on the card?
 $o="$r\out\cards"; New-Item -ItemType Directory -Force $o | Out-Null; Set-Location $app
 & $bun "$r\look\newcards.ts" ($app -replace '\\','/') "$eng\chrome.exe" 10 ($o -replace '\\','/') gens *> "$o\new.txt"; Get-Content "$o\new.txt" | Select-String 'card|^gen|^mac' | % { "$_".Substring(0,[Math]::Min(170,"$_".Length)) }
 $bits=[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes("file:///$($r -replace '\\','/')/look/bits.html")); $env:PORT=''
 $jobs=@(,@('stock',$cft,'')); Get-ChildItem $o -Filter *.flags | % { $jobs+=,@($_.BaseName,"$eng\chrome.exe",$_.FullName) }; $run=@()
 foreach($pass in @(@('bits',$bits,'3000'),@('visit',$CHECK,'30000'))){ $env:WAIT=$pass[2]
  foreach($j in $jobs){ if($j[0] -match '^new-([4-9]|10)$'){ continue }
   $f=@(if($j[2]){ Get-Content $j[2] | ? { $_ -and $_ -notmatch 'window-label' } }); while(@($run | ? { !$_.HasExited }).Count -ge 3){ Start-Sleep -Milliseconds 500 }
   $run+=Start-Process "$node\node.exe" -WindowStyle Hidden -PassThru -ArgumentList (@("$r\look\visit.mjs","$o\$($pass[0])-$($j[0]).json",$pass[1],$j[1])+$f | % { '"'+$_+'"' }); Start-Sleep 1 } }
 $run | Wait-Process -Timeout 240 -ErrorAction SilentlyContinue; & "$r\py\python.exe" "$r\look\bitshow.py" (Get-ChildItem $o -Filter bits-*.json | % FullName)
 "cards done: $(@(Get-ChildItem $o -Filter visit-*.json | ? Length -gt 1500).Count) of $(@($jobs | ? { $_[0] -notmatch '^new-([4-9]|10)$' }).Count) visits have an answer"
}
if($what -in 'probes','all'){
 $w=foreach($l in 'lane1','lane2','lane3','lane4'){ Start-Process powershell.exe -WindowStyle Hidden -PassThru -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File C:\gputest\run4.ps1 $l" -RedirectStandardOutput "$r\out\$l.txt" }
 $w | Wait-Process -Timeout 600; Get-Content "$r\out\lane1.txt","$r\out\lane2.txt","$r\out\lane3.txt","$r\out\lane4.txt"
}
if($what -in 'lane1','lane2'){
 $o="$r\out\pr160"; New-Item -ItemType Directory -Force $o | Out-Null; $env:ONCE='1'; $env:SANDBOX='1'
 $who=if($what -eq 'lane1'){ [ordered]@{ stock=@($cft); win=@("$eng\chrome.exe",'--fingerprint=4242','--fingerprint-platform=windows')+$ai } } else { [ordered]@{ host=@("$eng\chrome.exe",'--fingerprint=4242','--fingerprint-platform=windows','--fingerprint-gpu-host','--fingerprint-noise=2,fonts=0')+$ai; mac=@("$eng\chrome.exe",'--fingerprint=4242','--fingerprint-platform=macos')+$ai } }
 foreach($q in 'caps','caps2','play','hlsl','shtest','nan2','relaxed','share','kmap','math','wgpu','tex','aud2','opq'){ foreach($w in $who.Keys){ $env:PROBE="./$q.js"
  $a=@("$r\pr4\probes\p.mjs")+$who[$w]; $p=Start-Process "$node\node.exe" -WindowStyle Hidden -PassThru -ArgumentList ($a | % { '"'+$_+'"' }) -RedirectStandardOutput "$o\$w-$q.json" -RedirectStandardError "$o\$w-$q.err"
  if(!$p.WaitForExit(90000)){ & taskkill.exe /T /F /PID $p.Id | Out-Null; "timeout $w $q" } } }
 "$what done $((Get-ChildItem $o -Filter *.json | ? Length -gt 50).Count)"
}
if($what -eq 'lane3'){                                 # clocks that count from the same moment in two starts tell when the computer was started
 $o="$r\out\boot"; New-Item -ItemType Directory -Force $o,"$app\scripts\fflook" | Out-Null; $env:ONCE='1'; $env:SANDBOX='1'; $env:LATE='100000'; $env:PROBES='boot'; $env:PROBE='./boot.js'
 Copy-Item "$r\look\fflook.ts","$r\pr4\probes\boot.js" "$app\scripts\fflook\"; $ff=(Get-ChildItem "$r\ff-$FFTAG" -Recurse -Filter aliasmode.exe)[0].FullName
 $env:MOREPREFS='["\"media.autoplay.default\", 0","\"media.autoplay.blocking_policy\", 0","\"media.navigator.streams.fake\", true","\"media.navigator.permission.disabled\", true","\"dom.webgpu.enabled\", true"]'
 $m=@('--autoplay-policy=no-user-gesture-required','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream'); if(!((Get-CimInstance Win32_VideoController | % Name) -match 'NVIDIA|AMD|Radeon|Intel')){ $m+='--enable-unsafe-webgpu','--ignore-gpu-blocklist' }
 $who=[ordered]@{ stock=@($cft,'--disable-field-trial-config')+$m; windows=@("$eng\chrome.exe",'--fingerprint=4242','--fingerprint-platform=windows')+$ai+$m }
 foreach($i in 1,2){ foreach($w in $who.Keys){
  $c=Start-Process "$node\node.exe" -WindowStyle Hidden -PassThru -ArgumentList (@("$r\pr4\probes\p.mjs")+$who[$w] | % { '"'+$_+'"' }) -RedirectStandardOutput "$o\chromium-$w-$i.json" -RedirectStandardError "$o\chromium-$w-$i.err"
  if(!$c.WaitForExit(90000)){ & taskkill.exe /T /F /PID $c.Id | Out-Null; "timeout chromium $w" }
  $x=if($w -eq 'stock'){"$r\sf-$FFV\core\firefox.exe"}else{$ff}; $c=Start-Process $bun -WorkingDirectory $app -WindowStyle Hidden -PassThru -ArgumentList "scripts/fflook/fflook.ts `"$o\firefox-$w-$i.json`" `"$x`" $w" -RedirectStandardOutput "$o\firefox-$w-$i.log" -RedirectStandardError "$o\firefox-$w-$i.err"
  if(!$c.WaitForExit(120000)){ & taskkill.exe /T /F /PID $c.Id | Out-Null; "timeout firefox $w" } } }
 "the computer was started at $((Get-CimInstance Win32_OperatingSystem).LastBootUpTime.ToUniversalTime().ToString('MM-dd HH:mm:ss.fff'))"
 & "$r\py\python.exe" "$r\look\two.py" $o; & "$r\py\python.exe" "$r\look\cardclock.py" $o
}
if($what -eq 'lane4'){                                 # whox.com's quick and deep scan: normal Chrome and profiles that the app itself makes and starts
 $o="$r\out\whox"; New-Item -ItemType Directory -Force $o | Out-Null; $env:STOCK=$cft
 $c=Start-Process $bun -WorkingDirectory $app -WindowStyle Hidden -PassThru -ArgumentList "`"$r\look\whox.ts`" `"$app`" card stock,chromium:windows,chromium:windows,firefox:windows `"$o`"" -RedirectStandardOutput "$o\run.log" -RedirectStandardError "$o\run.err"
 if(!$c.WaitForExit(580000)){ & taskkill.exe /T /F /PID $c.Id | Out-Null; 'timeout whox' }; Get-Content "$o\run.log" -Tail 8
}
if($what -in 'random','all'){                         # thousands of random drawings, layouts, sounds, letters and calls: ours equals stock on this card
 $w=foreach($l in 'random1','random2'){ Start-Process powershell.exe -WindowStyle Hidden -PassThru -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File C:\gputest\run4.ps1 $l" -RedirectStandardOutput "$r\out\$l.txt" }
 $w | Wait-Process -Timeout 1200; Get-Content "$r\out\random1.txt","$r\out\random2.txt"
}
if($what -in 'random1','random2'){
 $o="$r\out\rnd"; New-Item -ItemType Directory -Force $o,"$app\scripts\fflook" | Out-Null; $env:ONCE='1'; $env:SANDBOX='1'; $env:OWN='windows'; $env:WINFONTS='x'; $env:MACFONTS='x'; $t=Get-Date
 $card=(Get-CimInstance Win32_VideoController | % Name) -match 'NVIDIA|AMD|Radeon|Intel'
 $q='fz2d','fz2dgl','fz2e','fzsvg','fzlay8','fzaud','fzgeo','fzwork','fzexp','fzintl','fzvid','vf10','fzgl','fzapi','fzapiw','fzrtc','fzcodec','fzreq','fzmix','tafont','unitq','gdiw','sitk','locw','tmet','gbox','gpix','gstroke','tgrey','emo','glp','glx','fzfall'
 function Wait-All($list,$s){ foreach($p in $list){ if(!$p.WaitForExit([Math]::Max(1000,$s*1000))){ & taskkill.exe /T /F /PID $p.Id | Out-Null; "timeout $($p.Id)" } } }
 if($what -eq 'random1'){
  Copy-Item "$r\look\fzreqserver.mjs","$r\look\fzreqpage.js" "$r\pr4\probes\"; $srv=Start-Process "$node\node.exe" -WindowStyle Hidden -PassThru -ArgumentList "`"$r\pr4\probes\fzreqserver.mjs`""
  $own=@(& $bun "$r\look\appargs.ts" ($app -replace '\\','/') "$eng\chrome.exe" windows 701 $(if($card){'0'}else{'1'}) | % { $_ -replace '^--fingerprint-noise=.*','--fingerprint-noise=2,fonts=0,text=0,emoji=0,curves=0,gradients=0,webgl=0' })
  $own | Set-Content "$o\flags-windows.txt"; $w=@($own | ? { $_ -match '^--window-size|^--text-|^--force-device-scale-factor' })+'--test-type'
  foreach($k in $q){ $env:PROBE="./$k.js"; foreach($i in 1,2){
   $list=foreach($n in "stock$i","own$i"){ $a=@("$r\pr4\probes\p.mjs")+$(if($n -like 'own*'){ @("$eng\chrome.exe")+$own }else{ @($cft)+$w+'--disable-field-trial-config' })
    Start-Process "$node\node.exe" -WindowStyle Hidden -PassThru -ArgumentList ($a | % { '"'+$_+'"' }) -RedirectStandardOutput "$o\$n.$k.json" -RedirectStandardError "$o\$n.$k.err" }
   Wait-All $list 240 } }
  Stop-Process -Id $srv.Id -ErrorAction SilentlyContinue; "Chromium $([int]((Get-Date)-$t).TotalSeconds) s"; & "$r\py\python.exe" "$r\look\fzr.py" $o cr 2
 } else {
  Copy-Item "$r\look\fflook.ts","$r\pr4\probes\*.js" "$app\scripts\fflook\"; Copy-Item "$r\look\auditx.ts" "$app\scripts\engine-audit\"; $ff=(Get-ChildItem "$r\ff-$FFTAG" -Recurse -Filter aliasmode.exe)[0].FullName
  $env:NOCANVAS='1'; $env:LATE='600000'; $env:PROBES=($q | ? { $_ -ne 'fz2dgl' }) -join ','
  foreach($i in 1,2){ foreach($n in 'stock','windows'){ $env:MOREPREFS=if($n -eq 'stock'){ '["\"gfx.font_rendering.cleartype_params.gamma\", 1800","\"gfx.font_rendering.cleartype_params.enhanced_contrast\", 50"'+$(if($card){''}else{',"\"webgl.force-enabled\", true"'})+']' }else{''}
   if($n -ne 'stock'){ Remove-Item Env:MOREPREFS -ErrorAction SilentlyContinue }; $x=if($n -eq 'stock'){"$r\sf-$FFV\core\firefox.exe"}else{$ff}
   Wait-All @(Start-Process $bun -WorkingDirectory $app -WindowStyle Hidden -PassThru -ArgumentList "scripts/fflook/fflook.ts `"$o\ff-$n-$i.json`" `"$x`" $n" -RedirectStandardOutput "$o\ff-$n-$i.log" -RedirectStandardError "$o\ff-$n-$i.err") 600 } }
  "Firefox $([int]((Get-Date)-$t).TotalSeconds) s"; & "$r\py\python.exe" "$r\look\fzr.py" $o ff 2 windows
 }
}
if($what -in 'gates','all'){ $env:FIREFOX_BIN="$r\sf-$FFV\core\firefox.exe"; $ffd=(Get-ChildItem "$r\ff-$FFTAG" -Recurse -Filter aliasmode.exe)[0].DirectoryName
 $tz=(Get-TimeZone).Id; Set-TimeZone -Id 'Central Standard Time'   # the zone that the gates' profiles claim, so stock shows it too
 Set-Location $app; & $bun scripts/gates/gates.mjs "chromium:$eng,firefox:$ffd" windows --only p,a,b --site "$r\site4" --out "$r\out\g160" --runtimes "$r\rt160" *> "$r\out\g160.txt"; "gates exit $LASTEXITCODE"; Set-TimeZone -Id $tz }
if($what -in 'tests','all'){
 $env:PYTHONPATH="$repo\python"; Set-Location "$repo\tests"
 $parts=@('test_profile.py test_browser_answers.py','test_webgl_geometry.py test_webgpu_vertices.py','test_stock_parity.py test_claims_hold.py test_call_codecs.py','test_gpu_catalogue.py test_host_mode.py test_second_display.py test_letters.py','test_media_devices.py test_window_badge.py test_start_of_computer.py','test_readback.py test_windows_fonts.py test_claimed_system.py','test_webgpu_textures.py test_texture_formats.py test_answers_per_system.py','test_shader_cache.py test_clock.py test_free_disk.py test_claimed_files.py')
 $n=0; $p=foreach($f in $parts){ $n++; $f=($f.Split(' ') | ? { Test-Path $_ }) -join ' '; Start-Process "$r\py\python.exe" -WindowStyle Hidden -PassThru -ArgumentList "-m pytest -q --tb=short -rf -p no:cacheprovider --modes=bare --personas=windows --binary `"$eng\chrome.exe`" $f" -RedirectStandardOutput "$r\out\t160-$n.txt" -RedirectStandardError "$r\out\t160-$n.err"; if($n % 3 -eq 0){ Start-Sleep 60 } }
 $p | Wait-Process -Timeout 900 -ErrorAction SilentlyContinue
 Get-ChildItem "$r\out\t160-*.txt" | % { "$($_.Name): $((Get-Content $_)[-1])"; Get-Content $_ | Select-String '^FAILED' | % { "  $_".Substring(0,[Math]::Min(200,"  $_".Length)) } }
}
