(async () => {
  const out = {ua: navigator.userAgent, cpu: navigator.hardwareConcurrency};
  const hash = (f) => { const b = new Uint32Array(f.buffer.slice(f.byteOffset, f.byteOffset + f.byteLength)); let h = 0x811c9dc5; for (const v of b) { h ^= v; h = Math.imul(h, 0x01000193); } return (h >>> 0).toString(16); };
  const sum = (f, a = 4500, z = 5000) => { let s = 0; for (let i = a; i < z; i++) s += Math.abs(f[i]); return s; };
  const run = async (name, make, channels = 1, length = 5000) => { try { const c = new OfflineAudioContext(channels, length, 44100); const extra = make(c); const b = (await c.startRendering()).getChannelData(0); out[name] = [sum(b, Math.max(0, length - 500), length), hash(b), extra ? extra() : undefined]; } catch (e) { out[name] = String(e); } };
  const osc = (c, type, f) => { const o = c.createOscillator(); if (type) o.type = type; o.frequency.value = f; o.start(0); return o; };
  const press = (c, o = {}) => { const p = c.createDynamicsCompressor(); for (const [k, v] of Object.entries({threshold: -50, knee: 40, ratio: 12, attack: 0, release: .25, ...o})) p[k].value = v; return p; };
  await run('fpjs', (c) => { osc(c, 'triangle', 10000).connect(press(c)).connect(c.destination); });
  await run('triangle', (c) => { osc(c, 'triangle', 10000).connect(c.destination); });
  await run('triangle440', (c) => { osc(c, 'triangle', 440).connect(c.destination); });
  await run('sine', (c) => { osc(c, 'sine', 10000).connect(c.destination); });
  await run('square', (c) => { osc(c, 'square', 1000).connect(c.destination); });
  await run('sawtooth', (c) => { osc(c, 'sawtooth', 1000).connect(c.destination); });
  await run('constant press', (c) => { const s = c.createConstantSource(); s.offset.value = .7; s.start(); s.connect(press(c)).connect(c.destination); });
  await run('sine press', (c) => { osc(c, 'sine', 10000).connect(press(c)).connect(c.destination); });
  await run('biquad', (c) => { const b = c.createBiquadFilter(); b.type = 'highpass'; b.frequency.value = 3000; osc(c, 'sine', 1000).connect(b).connect(c.destination); });
  await run('wave', (c) => { const o = osc(c, null, 1000); o.setPeriodicWave(c.createPeriodicWave(new Float32Array([0, 1, .5, .3]), new Float32Array([0, .2, .1, .7]))); o.connect(c.destination); });
  await run('convolver', (c) => { const v = c.createConvolver(); const b = c.createBuffer(1, 700, 44100); const d = b.getChannelData(0); for (let i = 0; i < 700; i++) d[i] = Math.fround(Math.exp(-i / 90) * ((i * 7919 % 101) / 50 - 1)); v.buffer = b; osc(c, 'sine', 1000).connect(v).connect(c.destination); });
  await run('shaper', (c) => { const w = c.createWaveShaper(); w.curve = new Float32Array([-1, -.3, .1, .4, 1]); w.oversample = '4x'; osc(c, 'sine', 1000).connect(w).connect(c.destination); });
  await run('panner', (c) => { const n = c.createPanner(); n.panningModel = 'HRTF'; n.positionX.value = 1; n.positionZ.value = -1; osc(c, 'sine', 1000).connect(n).connect(c.destination); }, 2, 9000);
  await run('stereo', (c) => { const n = c.createStereoPanner(); n.pan.value = .37; osc(c, 'sine', 1000).connect(n).connect(c.destination); }, 2);
  await run('delay', (c) => { const n = c.createDelay(); n.delayTime.value = .00137; osc(c, 'sine', 1000).connect(n).connect(c.destination); });
  await run('iir', (c) => { osc(c, 'sine', 1000).connect(c.createIIRFilter([.1, .2, .1], [1, -.5, .2])).connect(c.destination); });
  await run('gain ramp', (c) => { const g = c.createGain(); g.gain.setValueAtTime(.1, 0); g.gain.exponentialRampToValueAtTime(.9, .1); osc(c, 'sine', 1000).connect(g).connect(c.destination); });
  await run('resample', (c) => { const b = c.createBuffer(1, 4000, 32000); const d = b.getChannelData(0); for (let i = 0; i < 4000; i++) d[i] = Math.fround(((i * 7919) % 201) / 100 - 1); const s = c.createBufferSource(); s.buffer = b; s.start(); s.connect(c.destination); });
  for (const size of [2048, 256]) await run('analyser' + size, (c) => { const a = c.createAnalyser(); a.fftSize = size; osc(c, 'triangle', 1000).connect(a); a.connect(c.destination); return () => { const f = new Float32Array(a.frequencyBinCount); a.getFloatFrequencyData(f); return [f.reduce((x, v) => x + (isFinite(v) ? v : 0), 0), hash(f)]; }; });
  out.math = ['sin', 'cos', 'tan', 'exp', 'log', 'log10', 'log2', 'log1p', 'expm1', 'cbrt', 'sinh', 'cosh', 'tanh', 'asinh', 'acosh', 'atanh', 'asin', 'acos', 'atan'].map((n) => { let h = new Float64Array(400); for (let i = 0; i < 400; i++) h[i] = Math[n]((i + 1) / (n === 'acosh' ? 7 : 401) + (n === 'acosh' ? 1 : 0)); return n + ':' + hash(new Float32Array(h.buffer)); }).join(' ');
  return out;
})()
