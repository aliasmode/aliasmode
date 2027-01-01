(async () => { const o = {}; const type = ["audio/mp4;codecs=mp4a.40.2", "audio/webm;codecs=opus"].find((t) => MediaRecorder.isTypeSupported(t)); o.type = type;
  const run = async (rate, channels, bits) => { const track = new MediaStreamTrackGenerator({ kind: "audio" }), writer = track.writable.getWriter();
    const r = new MediaRecorder(new MediaStream([track]), { mimeType: type, ...(bits ? { audioBitsPerSecond: bits } : {}) }); let size = 0, end = 0; const log = [];
    const stopped = new Promise((q) => { r.onstop = () => { log.push("stop"); q(); }; }); r.onerror = (e) => { log.push("error " + (e.error ? e.error.name + ": " + e.error.message : e.type)); };
    r.ondataavailable = ({ data }) => { size += data.size; }; r.start(100); const n = Math.round(rate / 100);
    for (let i = 0; i < 60 && r.state !== "inactive"; i++) { const f = new Float32Array(n * channels).map((_, k) => Math.sin(k / 9) / 3); await writer.write(new AudioData({ format: "f32", sampleRate: rate, numberOfChannels: channels, numberOfFrames: n, timestamp: i * 10000, data: f })); await new Promise((q) => setTimeout(q, 5)); }
    if (r.state !== "inactive") r.stop(); await Promise.race([stopped, new Promise((q) => setTimeout(q, 3000))]); track.stop(); return log.join(", ") + (size > 600 ? ", sound" : size ? ", little" : ", nothing"); };
  for (const [rate, channels, bits] of [[48000, 1], [44100, 2], [48000, 6], [8000, 1], [16000, 1], [22050, 1], [24000, 2], [32000, 1], [64000, 1], [88200, 1], [96000, 1], [48000, 3], [48000, 4], [48000, 5], [48000, 8], [48000, 2, 8000], [48000, 2, 400000]]) { try { o[[rate, channels, bits || ""].join(" ").trim()] = await run(rate, channels, bits); } catch (e) { o[[rate, channels, bits || ""].join(" ").trim()] = e.name + ": " + e.message; } }
  return o; })()
