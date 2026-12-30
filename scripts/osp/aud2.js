(async () => {
  // Every way to make a sound that Chrome computes with code of its own for a processor kind or a system.
  const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join(""), o = {};
  const sha = async (d) => hex(new Uint8Array(await crypto.subtle.digest("SHA-256", d))).slice(0, 12);
  const run = async (k, build, { chans = 1, rate = 44100, n = 6000 } = {}) => {
    try {
      const c = new OfflineAudioContext(chans, n, rate), more = await build(c), b = await c.startRendering(), all = new Float32Array(n * chans);
      for (let i = 0; i < chans; i++) all.set(b.getChannelData(i), i * n);
      o[k] = await sha(all.buffer) + " " + [1000, 3000, 5000].map((i) => all[i]).join(" "); if (typeof more === "function") o[k + " +"] = await more();
    } catch (e) { o[k] = "E " + String(e).slice(0, 80); }
  };
  const osc = (c, type, f) => { const s = c.createOscillator(); s.type = type; s.frequency.value = f; s.start(); return s; };
  const out = (c, s) => s.connect(c.destination);
  const noise = (c, n = 6000, rate = c.sampleRate, chans = 1) => { const s = c.createBufferSource(), b = c.createBuffer(chans, n, rate); for (let j = 0; j < chans; j++) { const d = b.getChannelData(j); for (let i = 0; i < n; i++) d[i] = (((i + j * 77) * 48271) % 2003) / 1001.5 - 1; } s.buffer = b; s.start(); return s; };
  const param = (k, set, more) => run("param " + k, (c) => { const s = c.createConstantSource(); set(s.offset, c); s.connect(c.destination); s.start(); }, more);
  await param("linear", (p) => { p.setValueAtTime(.01, 0); p.linearRampToValueAtTime(1, .1); });
  await param("linear off grid", (p) => { p.setValueAtTime(.2, .01234); p.linearRampToValueAtTime(-3.3, .07777); p.linearRampToValueAtTime(.4, .12); });
  await param("linear k-rate", (p) => { p.automationRate = "k-rate"; p.setValueAtTime(.01, 0); p.linearRampToValueAtTime(1, .1); });
  await param("exponential", (p) => { p.setValueAtTime(.01, 0); p.exponentialRampToValueAtTime(1, .1); });
  await param("target", (p) => { p.setValueAtTime(.01, 0); p.setTargetAtTime(1, .01, .03); });
  await param("target slow", (p) => { p.setValueAtTime(3, 0); p.setTargetAtTime(-1, .0123, .3); });
  await param("target held", (p) => { p.setValueAtTime(3, 0); p.setTargetAtTime(-1, .0123, .3); p.cancelAndHoldAtTime(.07); });
  await param("curve", (p) => p.setValueCurveAtTime(new Float32Array([.1, .9, .2, .7, .3]), .01, .1));
  await param("curve long", (p) => p.setValueCurveAtTime(new Float32Array(100).map((_, i) => ((i * 7919) % 100) / 100), .00321, .09));
  await param("sine", (p, c) => { p.value = .3; const m = osc(c, "sine", 30); m.connect(p); });
  for (const f of [30, 55.5, 100, 172]) await run("osc sine " + f, (c) => out(c, osc(c, "sine", f)));
  for (const f of [3, 47, 82.41]) await run("osc sawtooth " + f, (c) => out(c, osc(c, "sawtooth", f)));
  for (const rate of [8000, 22050, 48000, 96000, 192000]) for (const t of ["sawtooth", "triangle"]) await run(`osc ${t} at ${rate}`, (c) => out(c, osc(c, t, 440)), { rate });
  await run("osc sweep", (c) => { const s = osc(c, "sawtooth", 100); s.frequency.setValueAtTime(100, 0); s.frequency.linearRampToValueAtTime(9000, .13); out(c, s); });
  await run("osc sweep exponential", (c) => { const s = osc(c, "square", 100); s.frequency.setValueAtTime(100, 0); s.frequency.exponentialRampToValueAtTime(9000, .13); out(c, s); });
  await run("osc detune moves", (c) => { const s = osc(c, "sawtooth", 440); s.detune.setValueAtTime(-1200, 0); s.detune.linearRampToValueAtTime(1200, .13); out(c, s); });
  await run("osc below zero", (c) => { const s = osc(c, "sawtooth", -440); out(c, s); });
  await run("wave of 200 parts", (c) => { const s = osc(c, "sine", 220), a = new Float32Array(200).map((_, i) => i ? ((i * 31) % 17) / 17 / i : 0), b = new Float32Array(200).map((_, i) => i ? ((i * 13) % 11) / 11 / i : 0); s.setPeriodicWave(c.createPeriodicWave(a, b)); out(c, s); });
  for (const fft of [32, 64, 128, 256, 512, 1024, 2048, 4096, 8192, 16384, 32768]) await run("analyser " + fft, (c) => { const a = c.createAnalyser(); a.fftSize = fft; noise(c, 40000).connect(a); out(c, a); return async () => { const f = new Float32Array(a.frequencyBinCount), b = new Uint8Array(a.frequencyBinCount); a.getFloatFrequencyData(f); a.getByteFrequencyData(b); return await sha(f.map((x) => Math.fround(10 ** (x / 20) * 1e4) | 0).buffer) + " " + await sha(b) + " " + await sha(f.buffer); }; }, { n: 36000 });
  for (const n of [64, 128, 1000, 4096, 20000]) for (const chans of [1, 2]) await run(`convolver ${n} ${chans}`, (c) => { const v = c.createConvolver(), b = c.createBuffer(chans, n, 44100); for (let j = 0; j < chans; j++) { const d = b.getChannelData(j); for (let i = 0; i < n; i++) d[i] = (((i + j) * 7919) % 1000 / 500 - 1) * (1 - i / n); } v.buffer = b; osc(c, "sawtooth", 440).connect(v); out(c, v); }, { chans, n: 12000 });
  await run("delay moves", (c) => { const d = c.createDelay(); d.delayTime.setValueAtTime(.001, 0); d.delayTime.linearRampToValueAtTime(.05, .13); osc(c, "sawtooth", 440).connect(d); out(c, d); });
  await run("delay loop", (c) => { const d = c.createDelay(), g = c.createGain(); d.delayTime.value = .0077; g.gain.value = .6; osc(c, "sawtooth", 440).connect(d); d.connect(g); g.connect(d); out(c, d); });
  for (const type of ["lowpass", "peaking"]) await run(`biquad ${type} moves`, (c) => { const f = c.createBiquadFilter(); f.type = type; f.Q.value = 3; f.gain.value = 7; f.frequency.setValueAtTime(200, 0); f.frequency.linearRampToValueAtTime(8000, .13); noise(c).connect(f); out(c, f); });
  await run("biquad noise", (c) => { const f = c.createBiquadFilter(); f.type = "lowpass"; f.frequency.value = 1200; noise(c).connect(f); out(c, f); });
  await run("biquad answer", (c) => { const f = c.createBiquadFilter(); f.type = "highshelf"; f.frequency.value = 900; f.gain.value = 7; noise(c).connect(f); out(c, f); return async () => { const q = new Float32Array(50).map((_, i) => 100 + i * 200), m = new Float32Array(50), p = new Float32Array(50); f.getFrequencyResponse(q, m, p); return await sha(m.buffer) + " " + await sha(p.buffer); }; });
  await run("iir", (c) => { const f = c.createIIRFilter([.1, .2, .1, -.05], [1, -.6, .2, .1]); noise(c).connect(f); out(c, f); return async () => { const q = new Float32Array(50).map((_, i) => 100 + i * 200), m = new Float32Array(50), p = new Float32Array(50); f.getFrequencyResponse(q, m, p); return await sha(m.buffer) + " " + await sha(p.buffer); }; });
  const comp = (k, set) => run("compressor " + k, (c) => { const d = c.createDynamicsCompressor(); set(d); const g = c.createGain(); g.gain.value = 2.5; noise(c).connect(g); g.connect(d); out(c, d); return async () => String(d.reduction); });
  await comp("plain", () => {}); await comp("hard", (d) => { d.knee.value = 0; d.ratio.value = 20; d.threshold.value = -30; d.attack.value = 0; }); await comp("slow", (d) => { d.attack.value = .2; d.release.value = .9; d.threshold.value = -50; }); await comp("moves", (d) => { d.threshold.setValueAtTime(-60, 0); d.threshold.linearRampToValueAtTime(0, .13); });
  for (const v of ["none", "2x", "4x"]) await run("shaper noise " + v, (c) => { const w = c.createWaveShaper(); w.curve = new Float32Array(257).map((_, i) => Math.fround(((i * 97) % 257) / 128 - 1)); w.oversample = v; noise(c).connect(w); out(c, w); });
  await run("rate", (c) => { const s = noise(c, 9000); s.playbackRate.value = 1.37; s.detune.value = 33; out(c, s); }); await run("rate moves", (c) => { const s = noise(c, 9000); s.playbackRate.setValueAtTime(.5, 0); s.playbackRate.linearRampToValueAtTime(2, .13); out(c, s); }); await run("loop", (c) => { const s = noise(c, 777); s.loop = true; s.loopStart = .0011; s.loopEnd = .0123; s.playbackRate.value = .91; out(c, s); });
  for (const rate of [8000, 48000, 96000]) await run("buffer of " + rate, (c) => out(c, noise(c, 9000, rate)));
  const wav = (n, rate, chans, bits) => { const bytes = bits / 8, a = new ArrayBuffer(44 + n * chans * bytes), v = new DataView(a), t = (p, s) => [...s].forEach((x, i) => v.setUint8(p + i, x.charCodeAt(0))); t(0, "RIFF"); v.setUint32(4, 36 + n * chans * bytes, true); t(8, "WAVEfmt "); v.setUint32(16, 16, true); v.setUint16(20, bits === 32 ? 3 : 1, true); v.setUint16(22, chans, true); v.setUint32(24, rate, true); v.setUint32(28, rate * chans * bytes, true); v.setUint16(32, chans * bytes, true); v.setUint16(34, bits, true); t(36, "data"); v.setUint32(40, n * chans * bytes, true); for (let i = 0; i < n * chans; i++) { const x = ((i * 48271) % 2003) / 1001.5 - 1; if (bits === 16) v.setInt16(44 + i * 2, x * 32767, true); else if (bits === 8) v.setUint8(44 + i, (x + 1) * 127); else if (bits === 24) { const y = Math.round(x * 8388607); v.setUint8(44 + i * 3, y & 255); v.setInt16(45 + i * 3, y >> 8, true); } else v.setFloat32(44 + i * 4, x, true); } return a; };
  for (const [from, to, chans, bits] of [[44100, 44100, 1, 16], [44100, 44100, 1, 24], [44100, 44100, 1, 8], [48000, 44100, 1, 16], [44100, 48000, 2, 16], [8000, 44100, 1, 32], [96000, 44100, 2, 24]]) { try { const c = new OfflineAudioContext(1, 128, to), b = await c.decodeAudioData(wav(9000, from, chans, bits)), d = b.getChannelData(0); o[`decode ${from} ${to} ${chans} ${bits}`] = d.length + " " + await sha(d.slice().buffer) + " " + d[777]; } catch (e) { o[`decode ${from} ${to} ${chans} ${bits}`] = "E " + String(e).slice(0, 80); } }
  for (const m of ["linear", "inverse", "exponential"]) await run("panner " + m, (c) => { const p = c.createPanner(); p.distanceModel = m; p.positionX.setValueAtTime(-7, 0); p.positionX.linearRampToValueAtTime(9, .13); p.positionZ.value = -1.3; p.coneInnerAngle = 60; p.coneOuterAngle = 200; p.coneOuterGain = .3; p.orientationX.value = .4; noise(c).connect(p); out(c, p); }, { chans: 2 });
  await run("panner HRTF moves", (c) => { const p = c.createPanner(); p.panningModel = "HRTF"; p.positionX.setValueAtTime(-7, 0); p.positionX.linearRampToValueAtTime(9, .13); p.positionZ.value = -1.3; noise(c).connect(p); out(c, p); }, { chans: 2 });
  await run("stereo moves", (c) => { const p = c.createStereoPanner(); p.pan.setValueAtTime(-1, 0); p.pan.linearRampToValueAtTime(1, .13); noise(c, 6000, 44100, 2).connect(p); out(c, p); }, { chans: 2 });
  await run("stereo to mono", (c) => out(c, noise(c, 6000, 44100, 2))); await run("six to two", (c) => out(c, noise(c, 6000, 44100, 6)), { chans: 2 }); await run("mono to six", (c) => out(c, noise(c)), { chans: 6 });
  await run("gain moves", (c) => { const g = c.createGain(); g.gain.setValueAtTime(0, 0); g.gain.linearRampToValueAtTime(1, .13); noise(c).connect(g); out(c, g); });
  return o;
})()
