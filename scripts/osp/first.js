(async () => {
  // First look at a new Mac engine: order of names, frames, WebGL with drawing, codecs, keys, times.
  const names = (o) => { try { return Object.getOwnPropertyNames(o); } catch { return []; } };
  const o = { ua: navigator.userAgent, win: names(window).join(), protos: {} };
  for (const n of names(window)) { let v; try { v = window[n]; } catch { continue; } if (typeof v === "function") o.protos[n] = names(v).join() + "|" + (v.prototype ? names(v.prototype).join() : ""); }
  o.nav = names(Navigator.prototype).join(); o.chrome = window.chrome ? names(window.chrome).join() : null;
  let t = performance.now(); const f = document.createElement("iframe"); document.body.append(f); o.frameWin = names(f.contentWindow).join(); o.firstFrame = +(performance.now() - t).toFixed(1);
  t = performance.now(); for (let i = 0; i < 60; i++) { const g = document.createElement("iframe"); document.body.append(g); g.contentWindow.Array; g.remove(); } o.sixtyFrames = +(performance.now() - t).toFixed(1);
  const gl = (type) => { const r = {}; let t = performance.now(); const c = document.createElement("canvas"); c.width = c.height = 64; const g = c.getContext(type, { antialias: true, preserveDrawingBuffer: true }); r.create = +(performance.now() - t).toFixed(1); if (!g) return { none: true };
    const e = g.getExtension("WEBGL_debug_renderer_info"); r.vendor = e && g.getParameter(e.UNMASKED_VENDOR_WEBGL); r.renderer = e && g.getParameter(e.UNMASKED_RENDERER_WEBGL); r.ext = g.getSupportedExtensions().join();
    const sh = (k, s) => { const x = g.createShader(k); g.shaderSource(x, s); g.compileShader(x); if (!g.getShaderParameter(x, g.COMPILE_STATUS)) r.error = g.getShaderInfoLog(x); return x; };
    const p = g.createProgram(); g.attachShader(p, sh(g.VERTEX_SHADER, "attribute vec2 p;varying vec2 v;void main(){v=p;gl_Position=vec4(p,0.,1.);}")); g.attachShader(p, sh(g.FRAGMENT_SHADER, "precision mediump float;varying vec2 v;void main(){gl_FragColor=vec4(v*.5+.5,sin(v.x*9.)*.5+.5,1.);}")); g.linkProgram(p); g.useProgram(p); r.link = g.getProgramParameter(p, g.LINK_STATUS);
    g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer()); g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, 0, 1]), g.STATIC_DRAW); g.enableVertexAttribArray(0); g.vertexAttribPointer(0, 2, g.FLOAT, false, 0, 0); g.clearColor(.2, .4, .6, 1); g.clear(g.COLOR_BUFFER_BIT); g.drawArrays(g.TRIANGLES, 0, 3);
    const px = new Uint8Array(64 * 64 * 4); g.readPixels(0, 0, 64, 64, g.RGBA, g.UNSIGNED_BYTE, px); let s = 0; for (const b of px) s = (s * 31 + b) >>> 0; r.sum = s; r.mid = [...px.slice((32 * 64 + 32) * 4, (32 * 64 + 32) * 4 + 4)].join(); r.err = g.getError();
    const x = g.createTexture(); g.bindTexture(g.TEXTURE_2D, x); g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, 64, 64, 0, g.RGBA, g.UNSIGNED_BYTE, px); g.generateMipmap(g.TEXTURE_2D); r.mip = g.getError(); r.time = +(performance.now() - t).toFixed(1); return r; };
  o.webgl = gl("webgl"); o.webgl2 = gl("webgl2"); o.webgl2b = gl("webgl2");
  const v = document.createElement("video"); o.codecs = ["video/mp4; codecs=\"avc1.42E01E\"", "video/mp4; codecs=\"hvc1.1.6.L93.B0\"", "audio/mp4; codecs=\"mp4a.40.2\"", "video/webm; codecs=\"vp9\"", "video/mp4; codecs=\"av01.0.05M.08\"", "audio/mpeg", "audio/flac"].map((c) => c + "=" + v.canPlayType(c)).join(" ");
  o.wv = await navigator.requestMediaKeySystemAccess("com.widevine.alpha", [{ initDataTypes: ["cenc"], videoCapabilities: [{ contentType: "video/mp4; codecs=\"avc1.42E01E\"" }] }]).then(() => "yes", (e) => String(e));
  try { const a = await navigator.gpu?.requestAdapter(); o.gpu = a ? { ...Object.fromEntries(["vendor", "architecture", "device", "description"].map((k) => [k, a.info[k]])), features: [...a.features].sort().join() } : String(a); } catch (e) { o.gpu = String(e); }
  const c2 = document.createElement("canvas"); c2.width = 200; c2.height = 60; const x2 = c2.getContext("2d"); x2.font = "20px Helvetica"; x2.fillText("Text \u{1F600} abc", 5, 30); const id = x2.getImageData(0, 0, 200, 60).data; let q = 0; for (const b of id) q = (q * 31 + b) >>> 0; o.canvas = q; o.textWidth = x2.measureText("mmMWwli10@#").width;
  o.voices = speechSynthesis.getVoices().length; o.mem = navigator.deviceMemory; o.cores = navigator.hardwareConcurrency; o.box = [innerWidth, innerHeight, outerWidth, outerHeight, screen.width, screen.height, devicePixelRatio].join();
  return o;
})()
