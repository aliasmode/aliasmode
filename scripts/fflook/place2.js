(async () => {
  // one triangle drawn in ways that give the same picture on every card: how many pixels differ from the first way
  const c = document.createElement("canvas"); c.width = c.height = 256; const g = c.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true }); if (!g) return { none: 1 };
  const prog = (vs, tf) => { const p = g.createProgram(); for (const [t, s] of [[g.VERTEX_SHADER, vs], [g.FRAGMENT_SHADER, "#version 300 es\nprecision highp float; in vec3 v; out vec4 o; void main(){ o=vec4(v,1.0);} "]]) { const o = g.createShader(t); g.shaderSource(o, s); g.compileShader(o); g.attachShader(p, o); } g.bindAttribLocation(p, 0, "a"); if (tf) g.transformFeedbackVaryings(p, ["gl_Position"], g.SEPARATE_ATTRIBS); g.linkProgram(p); return p; };
  const body = (pos) => `#version 300 es\nin vec2 a; out vec3 v; void main(){ v=vec3(a*0.5+0.5, 0.5); gl_Position=${pos};}`, one = prog(body("vec4(a,0.0,1.0)")), two = prog(body("vec4(a*2.0,0.0,2.0)")), cap = prog(body("vec4(a,0.0,1.0)"), true);
  g.enableVertexAttribArray(0);
  const px = (list) => list.map((v) => v / 128 - 1), shot = (p, pts, mode, n, el, view) => { g.useProgram(p); g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer()); g.bufferData(g.ARRAY_BUFFER, new Float32Array(px(pts)), g.STATIC_DRAW); g.vertexAttribPointer(0, 2, g.FLOAT, false, 0, 0); if (view) g.viewport(...view); else g.viewport(0, 0, 256, 256); g.clearColor(0, 0, 0, 0); g.clear(g.COLOR_BUFFER_BIT); if (el) { g.bindBuffer(g.ELEMENT_ARRAY_BUFFER, g.createBuffer()); g.bufferData(g.ELEMENT_ARRAY_BUFFER, new Uint16Array(el), g.STATIC_DRAW); g.drawElements(g[mode], el.length, g.UNSIGNED_SHORT, 0); } else g.drawArrays(g[mode], 0, n); const d = new Uint8Array(256 * 256 * 4); g.readPixels(0, 0, 256, 256, g.RGBA, g.UNSIGNED_BYTE, d); return d; };
  const cmp = (a, b) => { let n = 0, m = 0, e = 0; for (let i = 0; i < a.length; i += 4) { const q = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 3] - b[i + 3])); if (q) n++; if (a[i + 3] !== b[i + 3]) e++; else m = Math.max(m, q); } return [n, e, m]; }, out = {};
  for (const [name, T] of [["whole", [20, 30, 220, 50, 90, 230]], ["odd", [20.3, 30.7, 220.2, 50.6, 90.9, 230.1]]]) {
    const first = shot(one, T, "TRIANGLES", 3);
    out[name + " again"] = cmp(first, shot(one, T, "TRIANGLES", 3));
    out[name + " buffer holds a fourth point"] = cmp(first, shot(one, [...T, 0, 0], "TRIANGLES", 3));
    out[name + " drawn twice in one call"] = cmp(first, shot(one, [...T, ...T], "TRIANGLES", 6));
    out[name + " w is 2"] = cmp(first, shot(two, T, "TRIANGLES", 3));
    out[name + " position captured"] = cmp(first, shot(cap, T, "TRIANGLES", 3));
    out[name + " by index"] = cmp(first, shot(one, T, "TRIANGLES", 3, [0, 1, 2]));
    out[name + " fan"] = cmp(first, shot(one, T, "TRIANGLE_FAN", 3));
  }
  // a rectangle of two triangles, each with a buffer of its own or a third part from another buffer: pixels not covered along the shared edge
  const A = [20, 30, 220, 50, 90, 230], B2 = [220, 50, 90, 230, 240, 240, 20, 30], a = shot(one, A, "TRIANGLES", 3), b = shot(one, B2, "TRIANGLES", 3); let twice = 0, hole = 0; const all = shot(one, [...A, 220, 50, 90, 230, 240, 240], "TRIANGLES", 6);
  for (let i = 3; i < a.length; i += 4) { if (a[i] && b[i]) twice++; if (all[i] && !a[i] && !b[i]) hole++; } out["shared edge drawn twice, holes"] = [twice, hole];
  return out;
})()
