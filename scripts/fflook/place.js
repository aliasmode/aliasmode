(async () => {
  // where a shape lands: every vertex carries its own place in pixels, every pixel compares it with gl_FragCoord. Unit: 1/256 pixel
  const out = {}, W = 256, H = 256;
  const make = (tf) => {
    const c = document.createElement("canvas"); c.width = W; c.height = H; const g = c.getContext("webgl2", { antialias: false }); if (!g) return null; const fl = g.getExtension("EXT_color_buffer_float");
    const p = g.createProgram(), sh = (t, s) => { const o = g.createShader(t); g.shaderSource(o, s); g.compileShader(o); g.attachShader(p, o); };
    sh(g.VERTEX_SHADER, `#version 300 es\nin vec2 a; out vec2 v; void main(){ v=a; gl_Position=vec4(a/128.0-1.0,0.0,1.0);} `);
    sh(g.FRAGMENT_SHADER, `#version 300 es\nprecision highp float; in vec2 v; out vec4 o; void main(){ o=vec4(v-gl_FragCoord.xy, 1.0, 1.0);} `);
    if (tf) g.transformFeedbackVaryings(p, ["gl_Position"], g.SEPARATE_ATTRIBS);
    g.linkProgram(p); g.useProgram(p); g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer()); g.enableVertexAttribArray(0); g.vertexAttribPointer(0, 2, g.FLOAT, false, 0, 0);
    const t = g.createTexture(); g.bindTexture(g.TEXTURE_2D, t); g.texStorage2D(g.TEXTURE_2D, 1, g.RGBA32F, W, H); g.bindFramebuffer(g.FRAMEBUFFER, g.createFramebuffer()); g.framebufferTexture2D(g.FRAMEBUFFER, g.COLOR_ATTACHMENT0, g.TEXTURE_2D, t, 0); g.viewport(0, 0, W, H);
    return { g, fl, tf };
  };
  const draw = (k, pts, mode = "TRIANGLES") => { const g = k.g; g.bufferData(g.ARRAY_BUFFER, new Float32Array(pts), g.STATIC_DRAW); g.clearColor(0, 0, 0, 0); g.clear(g.COLOR_BUFFER_BIT); g.drawArrays(g[mode], 0, pts.length / 2); const d = new Float32Array(W * H * 4); g.readPixels(0, 0, W, H, g.RGBA, g.FLOAT, d); let n = 0, mx = 0, my = 0, sx = 0, sy = 0; for (let i = 0; i < d.length; i += 4) if (d[i + 3]) { n++; mx = Math.max(mx, Math.abs(d[i])); my = Math.max(my, Math.abs(d[i + 1])); sx += d[i]; sy += d[i + 1]; } const f = (v) => +(v * 256).toFixed(2); return [n, f(mx), f(my), f(sx / n), f(sy / n)]; };
  for (const tf of [false, true]) { const k = make(tf); if (!k || !k.fl) return { none: 1 }; const n = tf ? "captured " : "";
    if (!tf) { out.bits = k.g.getParameter(k.g.SUBPIXEL_BITS); const e = k.g.getExtension("WEBGL_debug_renderer_info"); out.card = k.g.getParameter(e ? e.UNMASKED_RENDERER_WEBGL : k.g.RENDERER); }
    for (const f of [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875]) { const a = 16 + f, b = 200 + f; out[`${n}square ${f}`] = draw(k, [a, a, b, a, a, b, a, b, b, a, b, b]); }
    out[`${n}triangle whole`] = draw(k, [16, 16, 200, 16, 16, 200]); out[`${n}triangle odd`] = draw(k, [16.25, 16.25, 200.25, 16.25, 16.25, 200.25]); out[`${n}triangle cover`] = draw(k, [0, 0, 512, 0, 0, 512]);
  }
  return out;
})()
