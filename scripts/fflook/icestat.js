(async () => {
  const pc = new RTCPeerConnection();
  pc.createDataChannel('x');
  const lines = [];
  const done = new Promise((r) => { pc.onicecandidate = (e) => { if (e.candidate) lines.push(e.candidate.candidate.replace(/\S+\.local/, '<name>').replace(/ \d{5} typ/, ' <port> typ')); else r(); }; });
  await pc.setLocalDescription(await pc.createOffer());
  await Promise.race([done, new Promise((r) => setTimeout(r, 5000))]);
  const st = [];
  (await pc.getStats()).forEach((s) => { if (s.type === 'local-candidate') st.push([s.candidateType, s.protocol, s.port > 1000 ? '<port>' : s.port, s.priority, Object.keys(s).join(',')].join(' ')); });
  pc.close();
  return { lines, st };
})()
