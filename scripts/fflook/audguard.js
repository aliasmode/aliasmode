(async () => {
  const sha256 = (bytes) => {
    const K = new Uint32Array([0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2]);
    const H = new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]);
    const l = bytes.length, nb = ((l + 9 + 63) >> 6) << 6;
    const m = new Uint8Array(nb); m.set(bytes); m[l] = 0x80;
    const bits = l * 8; const dv = new DataView(m.buffer);
    dv.setUint32(nb - 4, bits >>> 0); dv.setUint32(nb - 8, Math.floor(bits / 4294967296));
    const W = new Uint32Array(64);
    const r = (x, n) => (x >>> n) | (x << (32 - n));
    for (let o = 0; o < nb; o += 64) {
      for (let i = 0; i < 16; i++) W[i] = dv.getUint32(o + i * 4);
      for (let i = 16; i < 64; i++) {
        const s0 = r(W[i-15],7) ^ r(W[i-15],18) ^ (W[i-15] >>> 3);
        const s1 = r(W[i-2],17) ^ r(W[i-2],19) ^ (W[i-2] >>> 10);
        W[i] = (W[i-16] + s0 + W[i-7] + s1) >>> 0;
      }
      let [a,b,c,d,e,f,g,h] = H;
      for (let i = 0; i < 64; i++) {
        const t1 = (h + (r(e,6) ^ r(e,11) ^ r(e,25)) + ((e & f) ^ (~e & g)) + K[i] + W[i]) >>> 0;
        const t2 = ((r(a,2) ^ r(a,13) ^ r(a,22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      H[0]+=a; H[1]+=b; H[2]+=c; H[3]+=d; H[4]+=e; H[5]+=f; H[6]+=g; H[7]+=h;
    }
    return Array.from(H, x => x.toString(16).padStart(8, "0")).join("");
  };
  const sha = (arr) => sha256(new Uint8Array(arr.buffer));
  const sumAbs = (arr, from = 0) => { let s = 0; for (let i = from; i < arr.length; i++) s += Math.abs(arr[i]); return s; };
  const samples = async (ctx, frames) => {
    const out = new Float32Array(frames);
    (await ctx.startRendering()).copyFromChannel(out, 0);
    return out;
  };
  const res = {};

  // fingerprintjs getUnstableAudioFingerprint
  let ctx = new OfflineAudioContext(1, 5000, 44100);
  let osc = ctx.createOscillator();
  osc.type = "triangle"; osc.frequency.value = 10000;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -50; comp.knee.value = 40; comp.ratio.value = 12;
  comp.attack.value = 0; comp.release.value = 0.25;
  osc.connect(comp); comp.connect(ctx.destination); osc.start(0);
  let data = await samples(ctx, 5000);
  res.fpjs_sum = sumAbs(data, 4500);
  res.fpjs_sha = sha(data);

  // CreepJS: an AnalyserNode behind the compressor
  ctx = new OfflineAudioContext(1, 5000, 44100);
  const analyser = ctx.createAnalyser();
  osc = ctx.createOscillator();
  osc.type = "triangle"; osc.frequency.value = 10000;
  const dc = ctx.createDynamicsCompressor();
  dc.threshold.value = -50; dc.knee.value = 40; dc.attack.value = 0;
  osc.connect(dc); dc.connect(analyser); dc.connect(ctx.destination); osc.start(0);
  await ctx.startRendering();
  dc.disconnect(); osc.disconnect();
  const freq = new Float32Array(analyser.frequencyBinCount);
  analyser.getFloatFrequencyData(freq);
  const time = new Float32Array(analyser.fftSize);
  analyser.getFloatTimeDomainData(time);
  res.analyser_freq_sha = sha(freq);
  res.analyser_time_sha = sha(time);

  // a biquad lowpass on a sawtooth
  ctx = new OfflineAudioContext(1, 44100, 44100);
  osc = ctx.createOscillator(); osc.type = "sawtooth"; osc.frequency.value = 440;
  const f = ctx.createBiquadFilter(); f.type = "lowpass"; f.frequency.value = 1000; f.Q.value = 5;
  osc.connect(f); f.connect(ctx.destination); osc.start(0);
  data = await samples(ctx, 44100);
  res.biquad_sum = sumAbs(data);
  res.biquad_sha = sha(data);

  // a plain sine
  ctx = new OfflineAudioContext(1, 44100, 44100);
  osc = ctx.createOscillator(); osc.type = "sine"; osc.frequency.value = 1000;
  osc.connect(ctx.destination); osc.start(0);
  res.sine_sha = sha(await samples(ctx, 44100));
  return res;
})()
