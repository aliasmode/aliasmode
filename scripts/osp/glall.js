// every numeric limit of WebGL 1 and 2
(async () => { const out = {}; for (const k of ["webgl", "webgl2"]) { const gl = document.createElement("canvas").getContext(k); if (!gl) { out[k] = null; continue; } const e = gl.getExtension("WEBGL_debug_renderer_info"); const p = { renderer: gl.getParameter(e.UNMASKED_RENDERER_WEBGL) };
  for (const x of gl.getSupportedExtensions()) gl.getExtension(x);
  for (const n in gl) if (/^(MAX|MIN|ALIASED|UNIFORM_BUFFER_OFFSET|SUBPIXEL|SAMPLES)/.test(n)) { let v; try { v = gl.getParameter(gl[n]); } catch { continue; } if (v !== null && v !== undefined) p[n] = typeof v === "number" ? v : Array.from(v).join(); gl.getError(); }
  const a = gl.getExtension("EXT_texture_filter_anisotropic"); if (a) p.ANISO = gl.getParameter(a.MAX_TEXTURE_MAX_ANISOTROPY_EXT); const d = gl.getExtension("WEBGL_draw_buffers"); if (d) { p.DB = gl.getParameter(d.MAX_DRAW_BUFFERS_WEBGL); p.CA = gl.getParameter(d.MAX_COLOR_ATTACHMENTS_WEBGL); }
  const m = gl.getExtension("OVR_multiview2"); if (m) p.VIEWS = gl.getParameter(m.MAX_VIEWS_OVR); out[k] = p; } return out; })()
