async (urls) => {
  const pc = new RTCPeerConnection({ iceServers: [{ urls }] }), t0 = performance.now(), cands = [];
  const ended = new Promise((ok) => { setTimeout(ok, 20000); pc.onicecandidate = (e) => e.candidate ? cands.push([Math.round(performance.now() - t0), e.candidate.candidate, e.candidate.address, e.candidate.relatedAddress, e.candidate.relatedPort]) : ok(); });
  pc.createDataChannel('x'); pc.addTransceiver('audio');
  const offer = await pc.createOffer(); await pc.setLocalDescription(offer); await ended;
  const pick = (s) => s.split('\r\n').filter((l) => /^(o=|c=|a=candidate|a=rtcp:|m=|a=end)/.test(l)), stats = [];
  (await pc.getStats()).forEach((s) => { if (s.type === 'local-candidate') stats.push([s.candidateType, s.protocol, s.address, s.port, s.priority, s.url, s.relatedAddress, s.networkType, s.foundation]); });
  const r = { cands, offer: pick(offer.sdp), local: pick(pc.localDescription.sdp), stats, ms: Math.round(performance.now() - t0) }; pc.close(); return r;
}
