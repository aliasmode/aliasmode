(async () => {
  const hash = async (data) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", data), 0, 6)].map((b) => b.toString(16).padStart(2, "0")).join("");
  const render = async (build) => {
    const context = new OfflineAudioContext(1, 6000, 44100), wave = (type, hertz) => {
      const node = context.createOscillator(); node.type = type; node.frequency.value = hertz; node.start(); return node; };
    const node = build(context, wave); node.connect(context.destination);
    return [node, await hash((await context.startRendering()).getChannelData(0))];
  };
  const r = { filters: {}, decibels: [] };
  for (const type of ["lowpass", "highpass", "bandpass", "lowshelf", "highshelf", "peaking", "notch", "allpass"])
    [, r.filters[type]] = await render((context, wave) => {
      const filter = context.createBiquadFilter(); filter.type = type; filter.frequency.value = 900; filter.Q.value = 3; filter.gain.value = 7;
      wave("sawtooth", 440).connect(filter); return filter; });
  [, r.modulated] = await render((context, wave) => {
    const saw = wave("sawtooth", 440), gain = context.createGain(); gain.gain.value = 100;
    wave("sine", 30).connect(gain); gain.connect(saw.frequency); return saw; });
  [, r.low] = await render((context, wave) => wave("sine", 30));
  r.ramps = [];
  for (const set of [
    (offset) => { offset.setValueAtTime(0.01, 0); offset.linearRampToValueAtTime(1, 0.1); },
    (offset) => { offset.setValueAtTime(0.01, 0); offset.setTargetAtTime(1, 0.01, 0.03); },
    (offset) => offset.setValueCurveAtTime(new Float32Array(100).map((_, i) => ((i * 7919) % 100) / 100), 0.00321, 0.09)])
    r.ramps.push((await render((context) => { const node = context.createConstantSource(); set(node.offset); node.start(); return node; }))[1]);
  const noise = (i) => ((i * 48271) % 2003) / 1001.5 - 1;
  const file = new DataView(new ArrayBuffer(18044)), words = (at, value) => [...value].forEach((letter, i) => file.setUint8(at + i, letter.charCodeAt(0)));
  words(0, "RIFF"); words(8, "WAVEfmt "); words(36, "data");
  for (const [at, value] of [[4, 18036], [16, 16], [24, 48000], [28, 96000], [40, 18000]]) file.setUint32(at, value, true);
  for (const [at, value] of [[20, 1], [22, 1], [32, 2], [34, 16]]) file.setUint16(at, value, true);
  for (let i = 0; i < 9000; i++) file.setInt16(44 + 2 * i, noise(i) * 32767, true);
  r.resampled = await hash((await new OfflineAudioContext(1, 128, 44100).decodeAudioData(file.buffer)).getChannelData(0));
  const two = new OfflineAudioContext(2, 6000, 44100), six = two.createBuffer(6, 6000, 44100), player = two.createBufferSource();
  for (let j = 0; j < 6; j++) six.getChannelData(j).forEach((_, i, data) => { data[i] = noise(i + 77 * j); });
  player.buffer = six; player.connect(two.destination); player.start();
  const mixed = await two.startRendering();
  r.mixed = await hash(new Float32Array([...mixed.getChannelData(0), ...mixed.getChannelData(1)]));
  [, r.compressed] = await render((context, wave) => {
    const compressor = context.createDynamicsCompressor(); wave("sawtooth", 440).connect(compressor); return compressor; });
  r.echoes = [];
  const response = (context, length, value) => { const buffer = context.createBuffer(1, length, 44100); buffer.getChannelData(0).forEach((_, i, data) => { data[i] = value(i); }); return buffer; };
  for (const disableNormalization of [false, true])
    r.echoes.push((await render((context, wave) => {
      const echo = new ConvolverNode(context, { disableNormalization, buffer: response(context, 3001, (i) => noise(i) * (1 - i / 3001)) });
      wave("sawtooth", 440).connect(echo); return echo; }))[1]);
  r.echoes.push((await render((context) => {
    const echo = new ConvolverNode(context, { disableNormalization: true, buffer: response(context, 100, (i) => -1 / (i + 1)) });
    const player = context.createBufferSource(); player.buffer = response(context, 5000, (i) => i % 700 > 400 ? noise(i) : 0); player.connect(echo); player.start(); return echo; }))[1]);
  r.shaped = [];
  for (const oversample of ["2x", "4x"])
    r.shaped.push((await render((context, wave) => {
      const shaper = new WaveShaperNode(context, { curve: new Float32Array([-1, -0.3, 0, 0.8, 1]), oversample }); wave("sawtooth", 440).connect(shaper); return shaper; }))[1]);
  for (const fftSize of [256, 2048, 8192]) {
    const [analyser] = await render((context, wave) => {
      const node = context.createAnalyser(); node.fftSize = fftSize; wave("sawtooth", 997).connect(node); return node; });
    const levels = new Float32Array(analyser.frequencyBinCount); analyser.getFloatFrequencyData(levels);
    r.decibels.push(await hash(levels));
  }
  return [navigator.userAgentData ? (await navigator.userAgentData.getHighEntropyValues(["architecture"])).architecture : "", r];
})()
