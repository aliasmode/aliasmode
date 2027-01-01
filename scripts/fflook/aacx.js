(async () => {
  const o = {}, hex = (b) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  const late = (p, ms, v) => Promise.race([p, new Promise((q) => setTimeout(() => q(v), ms))]);
  const sup = async (c) => { try { return (await late(AudioEncoder.isConfigSupported(c), 3000, { supported: "late" })).supported; } catch (e) { return e.name; } };
  const base = { codec: "mp4a.40.2", sampleRate: 48000, numberOfChannels: 2 };
  o.rates = {}; for (const b of [undefined, 0, 8000, 16000, 32000, 48000, 64000, 96000, 100000, 128000, 160000, 192000, 256000, 320000, 512000, 1000000]) o.rates[b] = [await sup({ ...base, bitrate: b }), await sup({ ...base, sampleRate: 44100, numberOfChannels: 1, bitrate: b })].join();
  o.sizes = {}; for (const [r, c] of [[8000, 1], [22050, 2], [32000, 2], [44100, 2], [48000, 6], [48000, 3], [96000, 2]]) o.sizes[r + "/" + c] = await sup({ ...base, sampleRate: r, numberOfChannels: c });
  for (const c of ["mp4a.40.02", "mp4a.40.5", "mp4a.40.29", "mp4a.67", "aac"]) o["codec " + c] = await sup({ ...base, codec: c });
  for (const m of ["constant", "variable"]) o["mode " + m] = await sup({ ...base, bitrate: 128000, bitrateMode: m });
  // A tone that starts at 9600: where it comes out of the decoder tells the frames that the encoder puts before it.
  const sound = (r, c, from, n) => { const d = new Float32Array(n * c); for (let k = 0; k < c; k++) for (let i = 0; i < n; i++) d[k * n + i] = from + i < 9600 ? 0 : 0.5 * Math.sin((from + i - 9600) * 2 * Math.PI * 1000 / r); return new AudioData({ format: "f32-planar", sampleRate: r, numberOfChannels: c, numberOfFrames: n, timestamp: Math.round(from * 1e6 / r) + 5000, data: d }); };
  const encode = async (cfg, total, step) => {
    const out = [], one = {}; let err = "", conf = [];
    const e = new AudioEncoder({ output: (k, m) => { const b = new Uint8Array(k.byteLength); k.copyTo(b); out.push([k.timestamp, k.duration, k.byteLength, k.type, b]); if (m && m.decoderConfig) { const d = m.decoderConfig; conf.push([out.length, d.codec, d.sampleRate, d.numberOfChannels, d.description ? hex(new Uint8Array(d.description.buffer || d.description)) : "none"].join(" ")); one.d ??= d; } }, error: (x) => { err = x.name + ": " + x.message; } });
    try {
      e.configure(cfg); for (let f = 0; f < total; f += step) { const a = sound(cfg.sampleRate, cfg.numberOfChannels, f, Math.min(step, total - f)); e.encode(a); a.close(); }
      await new Promise((q) => setTimeout(q, 500)); one.before = out.length; await late(e.flush(), 4000); const n = out.length;
      const s = { n: n, beforeFlush: one.before, conf: conf.join(" ; "), times: out.slice(0, 4).map((x) => x[0]).join() + " .. " + out.slice(-2).map((x) => x[0]).join(), dur: [...new Set(out.map((x) => x[1]))].join(), type: [...new Set(out.map((x) => x[3]))].join(), sizes: out.slice(0, 6).map((x) => x[2]).join() + " .. " + out.slice(-3).map((x) => x[2]).join(), sum: out.reduce((a, x) => a + x[2], 0), head: out.slice(0, 2).map((x) => hex(x[4].slice(0, 12))).join(" ") };
      const pcm = []; const dec = new AudioDecoder({ output: (a) => { const x = new Float32Array(a.numberOfFrames); a.copyTo(x, { planeIndex: 0, format: "f32-planar" }); pcm.push(...x); a.close(); }, error: (x) => { s.dec = x.name + x.message; } });
      dec.configure(one.d); for (const x of out) dec.decode(new EncodedAudioChunk({ type: "key", timestamp: x[0], duration: x[1], data: x[4] })); await late(dec.flush(), 4000);
      s.decoded = pcm.length; const at = pcm.findIndex((x) => Math.abs(x) > 0.2); s.onset = at; let sq = 0; for (let i = at + 4000; i < at + 14000; i++) sq += pcm[i] ** 2; s.level = Math.sqrt(sq / 10000).toFixed(3);
      if (e.state === "configured") { out.length = 0; conf.length = 0; const a = sound(cfg.sampleRate, cfg.numberOfChannels, 0, 2048); e.encode(a); a.close(); await late(e.flush(), 3000); s.again = out.map((x) => x[0] + ":" + x[2]).join() + " " + conf.join(); }
      s.err = err; return s;
    } catch (x) { return x.name + ": " + x.message + " " + err; }
  };
  o["48/2/128"] = await encode({ ...base, bitrate: 128000 }, 48000, 480);
  o["48/2/128 big"] = await encode({ ...base, bitrate: 128000 }, 40960, 4096);
  o["48/2/none"] = await encode({ ...base }, 30000, 1024);
  o["44/1/96"] = await encode({ ...base, sampleRate: 44100, numberOfChannels: 1, bitrate: 96000 }, 44100, 441);
  o["44/1/64"] = await encode({ ...base, sampleRate: 44100, numberOfChannels: 1, bitrate: 64000 }, 44100, 441);
  o["48/6/192"] = await encode({ ...base, numberOfChannels: 6, bitrate: 192000 }, 30000, 1024);
  o["48/2/128 adts"] = await encode({ ...base, bitrate: 128000, aac: { format: "adts" } }, 30000, 1024);
  o["48/2/128 constant"] = await encode({ ...base, bitrate: 128000, bitrateMode: "constant" }, 30000, 1024);
  o["short 100"] = await encode({ ...base, bitrate: 128000 }, 100, 100);
  for (const [m, bits] of [["audio/mp4;codecs=mp4a.40.2"], ["audio/mp4;codecs=mp4a.40.2", 64000], ["audio/mp4"], ["video/mp4;codecs=avc1,mp4a.40.2"], ["video/mp4;codecs=avc1.42E01E,mp4a.40.2"], ["audio/webm;codecs=mp4a.40.2"], ["video/x-matroska;codecs=avc1,mp4a.40.2"]]) {
    const key = "rec " + m + (bits ? " " + bits : ""); if (!MediaRecorder.isTypeSupported(m)) { o[key] = "no"; continue; } if (m.startsWith("video")) { o[key] = "yes"; continue; }
    try {
      const track = new MediaStreamTrackGenerator({ kind: "audio" }), w = track.writable.getWriter(), r = new MediaRecorder(new MediaStream([track]), { mimeType: m, ...(bits ? { audioBitsPerSecond: bits } : {}) }), parts = []; r.ondataavailable = (e) => parts.push(e.data);
      const end = new Promise((q) => { r.onstop = () => q(""); r.onerror = (e) => q("error " + (e.error && e.error.name)); }); r.start(); const stop = performance.now() + 1500;
      for (let f = 0; performance.now() < stop; f += 480) { await w.write(sound(48000, 2, f, 480)); await new Promise((q) => setTimeout(q, 4)); }
      r.stop(); const why = await late(end, 4000, "late"); const b = new Uint8Array(await new Blob(parts).arrayBuffer()); let s = ""; for (let j = 0; j < Math.min(b.length, 100000); j++) s += String.fromCharCode(b[j]);
      const boxes = [...s.matchAll(/ftyp|moov|trak|edts|elst|mdhd|esds|mp4a|btrt|sgpd|sbgp|moof|trun|tfdt|mdat|mfra/g)].slice(0, 24).map((x) => x[0]).join(), at = s.indexOf("esds"); o[key] = [why, r.mimeType, r.audioBitsPerSecond, b.length > 0, boxes, hex(b.slice(at, at + 56))].join(" | ");
    } catch (e) { o[key] = e.name + ": " + e.message; }
  }
  return o;
})()
