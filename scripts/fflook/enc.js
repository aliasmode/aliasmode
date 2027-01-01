(async () => { const o={};
for(const t of ['video/mp4; codecs="hvc1.1.6.L93.B0"','video/mp4; codecs=hvc1','video/x-matroska;codecs=hvc1','video/mp4; codecs="avc1.42E01E"','video/mp4; codecs="av01.0.08M.08"','video/mp4'])o["rec "+t]=MediaRecorder.isTypeSupported(t);
for(const [n,c] of [["hevc","hvc1.1.6.L93.B0"],["h264","avc1.42001f"],["av1","av01.0.04M.08"]]){for(const acc of ["no-preference","prefer-hardware","prefer-software"]){try{const r=await VideoEncoder.isConfigSupported({codec:c,width:1280,height:720,bitrate:2e6,framerate:30,hardwareAcceleration:acc});o["enc "+n+" "+acc]=r.supported}catch(e){o["enc "+n+" "+acc]="x"}}
try{const r=await VideoDecoder.isConfigSupported({codec:c,hardwareAcceleration:"prefer-hardware"});o["dec "+n+" hw"]=r.supported}catch(e){o["dec "+n+" hw"]="x"}}
try{const r=await navigator.mediaCapabilities.encodingInfo({type:"record",video:{contentType:'video/mp4; codecs="hvc1.1.6.L93.B0"',width:1280,height:720,bitrate:2e6,framerate:30}});o.encinfo=r.supported+" "+r.powerEfficient}catch(e){o.encinfo="x"}
return o })()
