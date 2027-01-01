(async () => {
  const o = {}, hex = (b) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  const c = document.createElement("canvas"); c.width = 640; c.height = 360; const g = c.getContext("2d"); document.body.append(c); let i = 0;
  const id = setInterval(() => { g.fillStyle = `hsl(${i++ * 40} 80% 50%)`; g.fillRect(0, 0, 640, 360); }, 40);
  const info = (f) => { const r = f.visibleRect || {}, s = f.colorSpace || {}; const v = [f.format, f.codedWidth + "x" + f.codedHeight, [r.x, r.y, r.width, r.height].join(), s.primaries, s.transfer, s.matrix, s.fullRange].join(" "); f.close(); return v; };
  for (const m of ["", "video/webm;codecs=vp8", "video/webm;codecs=vp9", "video/webm;codecs=av01", "video/webm;codecs=h264", "video/mp4;codecs=avc1", "video/mp4;codecs=avc1.640028", "video/mp4;codecs=vp9", "video/mp4;codecs=av01", "video/mp4;codecs=hvc1", "video/mp4;codecs=avc1,mp4a.40.2", "video/x-matroska;codecs=avc1"]) {
    const k = "rec " + (m || "default"); if (!MediaRecorder.isTypeSupported(m)) { o[k] = "no"; continue; }
    try {
      const r = new MediaRecorder(c.captureStream(), m ? { mimeType: m } : {}), parts = []; r.ondataavailable = (e) => parts.push(e.data);
      const end = new Promise((q, j) => { r.onstop = q; r.onerror = (e) => j(e.error || e); setTimeout(() => j(Error("late")), 6000); }); r.start(); await new Promise((q) => setTimeout(q, 900)); r.stop(); await end;
      const blob = new Blob(parts, { type: r.mimeType }), b = new Uint8Array(await blob.arrayBuffer()); let s = ""; for (let j = 0; j < Math.min(b.length, 200000); j++) s += String.fromCharCode(b[j]);
      const a = s.indexOf("avcC"), h = s.indexOf("hvcC"), v = s.indexOf("vpcC"), w = s.match(/(Lavf|Chrome|Firefox|QTmux|mozilla|libwebm)[\w .\-]{0,24}/i);
      o[k] = [r.mimeType, r.videoBitsPerSecond, "head " + hex(b.slice(0, 32)), a > 0 ? "avcC " + hex(b.slice(a + 4, a + 48)) : "", h > 0 ? "hvcC " + hex(b.slice(h + 4, h + 40)) : "", v > 0 ? "vpcC " + hex(b.slice(v + 4, v + 16)) : "", w ? w[0] : ""].join(" | ");
      const e = document.createElement("video"); e.muted = true; e.src = URL.createObjectURL(blob); document.body.append(e);
      const meta = await Promise.race([new Promise((q) => { e.requestVideoFrameCallback((n, x) => q(Object.keys(x).sort().join() + " " + (x.processingDuration === undefined ? "none" : x.processingDuration > 0 ? "time" : "0"))); e.play().catch((z) => q(z.name)); }), new Promise((q) => setTimeout(() => q("no frame " + (e.error && e.error.message)), 4000))]);
      let f = "-"; try { f = info(new VideoFrame(e)); } catch (z) { f = z.name; } o[k + " play"] = meta + " | " + f; e.remove();
    } catch (e) { o[k] = (e.name || "") + ": " + (e.message || e); }
  }
  clearInterval(id); return o;
})()
