(async () => { try { return await Promise.race([(async () => {
  const sound = (from, frames) => new AudioData({ format: "f32", sampleRate: 48000, numberOfChannels: 1, numberOfFrames: frames, timestamp: from / 0.048,
    data: Float32Array.from({ length: frames }, (_, i) => from + i < 9600 ? 0 : Math.sin((from + i - 9600) / 8) / 2) });
  const chunks = [], heard = [];
  let config;
  const encoder = new AudioEncoder({ output: (chunk, { decoderConfig }) => { chunks.push(chunk); config ??= decoderConfig; }, error: () => {} });
  encoder.configure({ codec: "mp4a.40.2", sampleRate: 48000, numberOfChannels: 1, bitrate: 128000 });
  for (let from = 0; from < 30000; from += 1000) encoder.encode(sound(from, 1000));
  await encoder.flush();
  const decoder = new AudioDecoder({ output: (data) => {
    const frames = new Float32Array(data.numberOfFrames);
    data.copyTo(frames, { planeIndex: 0, format: "f32-planar" }); heard.push(...frames); data.close();
  }, error: () => {} });
  decoder.configure(config);
  for (const chunk of chunks) decoder.decode(chunk);
  await decoder.flush();
  const track = new MediaStreamTrackGenerator({ kind: "audio" }), writer = track.writable.getWriter();
  const recorder = new MediaRecorder(new MediaStream([track]), { mimeType: "audio/mp4;codecs=mp4a.40.2" });
  const recorded = new Promise((resolve) => { recorder.ondataavailable = (event) => resolve(event.data); });
  const started = new Promise((resolve) => { recorder.onstart = resolve; });
  recorder.start();
  for (let from = 0; from < 48000; from += 480) await writer.write(sound(from, 480));
  await started; recorder.stop();
  const file = await (await recorded).arrayBuffer();
  const played = file.byteLength && (await new OfflineAudioContext(1, 1, 48000).decodeAudioData(file)).duration;
  return { chunks: chunks.length, times: chunks.slice(0, 3).map((chunk) => chunk.timestamp), description: [...new Uint8Array(config.description)],
    silence: heard.findIndex((value) => Math.abs(value) > 0.2) - 9600, played };
})(), new Promise((q) => setTimeout(() => q({ late: true }), 20000))]); } catch (e) { return { error: e.name + ": " + e.message }; } })()