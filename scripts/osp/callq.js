(async () => {
  const listed = (side) => side.getCapabilities('video').codecs, written = (c) => [c.mimeType, c.sdpFmtpLine].filter(Boolean).join(' ');
  async function call(...wanted) {
    const codecs = wanted.map((t) => listed(RTCRtpReceiver).find((c) => t.test(written(c)))); if (codecs.includes(undefined)) return 'not listed';
    const canvas = document.createElement('canvas'); canvas.width = 640; canvas.height = 360; const context = canvas.getContext('2d'); let step = 0;
    const drawing = setInterval(() => { context.fillStyle = `hsl(${step += 9} 80% 50%)`; context.fillRect(step % 600, 40, 60, 60); }, 30);
    const [from, to] = [new RTCPeerConnection(), new RTCPeerConnection()];
    from.onicecandidate = ({candidate}) => to.addIceCandidate(candidate); to.onicecandidate = ({candidate}) => from.addIceCandidate(candidate);
    try {
      const track = canvas.captureStream(30).getVideoTracks()[0]; from.addTransceiver(track, {direction: 'sendonly'}).setCodecPreferences(codecs);
      await from.setLocalDescription(); await to.setRemoteDescription(from.localDescription); await to.setLocalDescription(); await from.setRemoteDescription(to.localDescription);
      const began = performance.now(); let out, got;
      for (; performance.now() < began + 12000; await new Promise((r) => setTimeout(r, 100))) {
        const a = [...(await from.getStats()).values()], b = [...(await to.getStats()).values()];
        out = a.find((x) => x.type === 'outbound-rtp'); got = b.find((x) => x.type === 'inbound-rtp');
        if (got?.framesDecoded > 5) return [written(b.find((x) => x.id === got.codecId)), Math.round(performance.now() - began) + ' ms', out?.encoderImplementation, out?.powerEfficientEncoder, got.decoderImplementation, got.powerEfficientDecoder];
      }
      return ['no picture', from.iceConnectionState, 'encoded', out?.framesEncoded, 'sent', out?.framesSent, out?.encoderImplementation, out?.qualityLimitationReason, 'received', got?.framesReceived, 'decoded', got?.framesDecoded, got?.decoderImplementation, 'keys', got?.keyFramesDecoded, 'pli', got?.pliCount];
    } finally { clearInterval(drawing); from.close(); to.close(); }
  }
  const r = { lists: listed(RTCRtpSender).map(written).filter((x) => /H264|H265/.test(x)) };
  for (const [n, w] of [['vp8', [/VP8/]], ['base', [/packetization-mode=1;profile-level-id=42e0/]], ['main', [/packetization-mode=1;profile-level-id=4d/]], ['high', [/packetization-mode=1;profile-level-id=64/]], ['hevc', [/H265/, /VP8/]], ['hevcOnly', [/H265/]]]) { try { r[n] = await call(...w); } catch (e) { r[n] = String(e); } }
  return r;
})()
