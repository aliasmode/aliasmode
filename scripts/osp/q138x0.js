(() => {
  const out = {};
  for (const kind of ["webgl", "webgl2"]) {
    const c = document.createElement("canvas"); c.width = c.height = 32; const gl = c.getContext(kind, { antialias: false, preserveDrawingBuffer: true }); const r = out[kind] = {};
    if (!gl) { r.none = true; continue; }
    const two = kind === "webgl2", inst = two ? gl : gl.getExtension("ANGLE_instanced_arrays"), suffix = two ? "" : "ANGLE";
    gl.getExtension("OES_element_index_uint"); const multi = gl.getExtension("WEBGL_multi_draw");
    const errs = () => { const l = []; for (let i = 0; i < 6; i++) { const e = gl.getError(); if (!e) break; l.push(e); } return l.join("+") || "0"; };
    const info = gl.getExtension("WEBGL_debug_renderer_info"); r.card = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER)).slice(0, 70); errs();
    const program = (vs, fs) => { const p = gl.createProgram(); for (const [t, s] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const h = gl.createShader(t); gl.shaderSource(h, s); gl.compileShader(h); gl.attachShader(p, h); }
      gl.bindAttribLocation(p, 0, "a"); gl.bindAttribLocation(p, 1, "b"); gl.linkProgram(p); return p; };
    const plain = program("attribute vec2 a; void main() { gl_Position = vec4(a, 0., 1.); gl_PointSize = 8.; }", "void main() { gl_FragColor = vec4(1., .5, 0., 1.); }");
    const coloured = program("attribute vec4 a; attribute vec4 b; varying vec4 v; void main() { gl_Position = vec4(a.xy, 0., 1.); gl_PointSize = 8.; v = vec4(b.xyz * .5 + .25, b.w * .5 + .25); }", "precision mediump float; varying vec4 v; void main() { gl_FragColor = v; }");
    const buffer = (target, data) => { const b = gl.createBuffer(); gl.bindBuffer(target, b); gl.bufferData(target, data, gl.STATIC_DRAW); return b; };
    const at = (x, y) => { const p = new Uint8Array(4); gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, p); return p.join(","); };
    const draw = (name, f, x = 16, y = 16) => { gl.clearColor(0, 0, 1, 1); gl.clear(gl.COLOR_BUFFER_BIT); errs(); let t = ""; try { f(); } catch (e) { t = "throws " + e.name + " "; } const e = errs(); r[name] = t + "E" + e + " " + at(x, y); errs(); };
    const A = gl.ARRAY_BUFFER, E = gl.ELEMENT_ARRAY_BUFFER, T = gl.TRIANGLES, P = gl.POINTS, S = gl.UNSIGNED_SHORT;
    gl.useProgram(plain); const two2 = buffer(A, new Float32Array([-1, -1, 1, -1])); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    draw("good", () => gl.drawArrays(P, 0, 2), 0, 0);
    draw("last vertex beyond", () => gl.drawArrays(T, 0, 3), 16, 8);
    draw("all beyond, near", () => gl.drawArrays(P, 2, 1)); draw("all beyond, far", () => gl.drawArrays(P, 5000, 1)); draw("ten thousand", () => gl.drawArrays(P, 0, 1e4));
    buffer(E, new Uint16Array([0, 1, 9])); draw("index beyond", () => gl.drawElements(T, 3, S, 0), 16, 8); draw("more than the indices", () => gl.drawElements(T, 6, S, 0), 16, 8); draw("offset beyond", () => gl.drawElements(T, 3, S, 600), 16, 8); draw("offset partly beyond", () => gl.drawElements(P, 3, S, 2), 31, 0);
    buffer(E, new Uint16Array([0, 1, 65535])); draw("index 65535", () => gl.drawElements(T, 3, S, 0), 16, 8);
    buffer(E, new Uint32Array([0, 1, 4294967294])); draw("index 2^32-2", () => gl.drawElements(T, 3, gl.UNSIGNED_INT, 0), 16, 8); buffer(E, new Uint32Array([0, 1, 1e6])); draw("index a million", () => gl.drawElements(T, 3, gl.UNSIGNED_INT, 0), 16, 8);
    if (two) { buffer(E, new Uint16Array([0, 1, 9])); draw("range without the index", () => gl.drawRangeElements(T, 0, 1, 3, S, 0), 16, 8); }
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 12); draw("starts in the last vertex", () => gl.drawArrays(P, 0, 1)); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 4000); draw("pointer beyond", () => gl.drawArrays(P, 0, 1)); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 255, 0); errs();
    gl.bindBuffer(A, gl.createBuffer()); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0); draw("buffer without data", () => gl.drawArrays(P, 0, 1)); gl.bufferData(A, 0, gl.STATIC_DRAW); draw("buffer of 0 bytes", () => gl.drawArrays(P, 0, 1));
    gl.bufferData(A, 64, gl.STATIC_DRAW); draw("buffer of zeros", () => gl.drawArrays(P, 0, 1)); gl.bufferData(A, 4, gl.STATIC_DRAW); draw("buffer made smaller", () => gl.drawArrays(P, 0, 1));
    gl.useProgram(coloured); gl.bindBuffer(A, two2); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    for (const [name, size, type, normal] of [["float", 4, "FLOAT", false], ["three floats", 3, "FLOAT", false], ["one float", 1, "FLOAT", false], ["bytes", 4, "UNSIGNED_BYTE", true], ["three bytes", 3, "UNSIGNED_BYTE", true], ["shorts", 2, "SHORT", false]]) {
      const b = buffer(A, new Uint8Array(16).fill(63)); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, size, gl[type], normal, 0, 0); draw("second attribute beyond, " + name, () => gl.drawArrays(P, 1000, 1)); gl.bindBuffer(A, two2); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(A, b); gl.vertexAttribPointer(1, size, gl[type], normal, 16, 0); draw("second attribute partly beyond, " + name, () => gl.drawArrays(P, 1, 1), 31, 0); }
    if (inst) { gl.useProgram(plain); gl.disableVertexAttribArray(1); gl.bindBuffer(A, two2); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      draw("instances, vertex beyond", () => inst["drawArraysInstanced" + suffix](P, 5000, 1, 2));
      gl.useProgram(coloured); buffer(A, new Float32Array(4).fill(1)); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 0, 0); inst["vertexAttribDivisor" + suffix](1, 1);
      draw("instances beyond", () => inst["drawArraysInstanced" + suffix](P, 0, 1, 9), 0, 0); buffer(E, new Uint16Array([0, 1, 1])); draw("instances beyond, indexed", () => inst["drawElementsInstanced" + suffix](P, 3, S, 0, 9), 0, 0); inst["vertexAttribDivisor" + suffix](1, 0); gl.disableVertexAttribArray(1); }
    gl.useProgram(plain); gl.bindBuffer(A, two2); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    if (multi) { draw("many draws, one beyond", () => multi.multiDrawArraysWEBGL(P, new Int32Array([0, 5000]), 0, new Int32Array([1, 1]), 0, 2), 0, 0); buffer(E, new Uint16Array([0, 1, 9])); draw("many indexed draws, one beyond", () => multi.multiDrawElementsWEBGL(P, new Int32Array([1, 3]), 0, S, new Int32Array([0, 0]), 0, 2), 0, 0); }
    if (two) { const b = gl.createBuffer(); gl.bindBuffer(gl.UNIFORM_BUFFER, b); gl.bufferData(gl.UNIFORM_BUFFER, 16, gl.STATIC_DRAW); const p = gl.createProgram();
      for (const [t, s] of [[gl.VERTEX_SHADER, "#version 300 es\nlayout(std140) uniform U { vec4 q[4]; }; void main() { gl_Position = vec4(0., 0., 0., 1.) + q[3]; gl_PointSize = 8.; }"], [gl.FRAGMENT_SHADER, "#version 300 es\nprecision mediump float; out vec4 o; void main() { o = vec4(1., .5, 0., 1.); }"]]) { const h = gl.createShader(t); gl.shaderSource(h, s); gl.compileShader(h); gl.attachShader(p, h); }
      gl.linkProgram(p); gl.useProgram(p); gl.disableVertexAttribArray(0); gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, b); draw("uniform block too small", () => gl.drawArrays(P, 0, 1)); }
    const c3 = document.createElement("canvas"); c3.width = c3.height = 32; const g3 = c3.getContext(kind); if (!g3) continue;
    for (const [name, first, count] of [["first and count too large", 2147483647, 2], ["a million", 0, 1e6], ["first 2^31-2", 2147483646, 1]]) {
      const p = g3.createProgram(); for (const [t, x] of [[g3.VERTEX_SHADER, "attribute vec2 a; void main() { gl_Position = vec4(a, 0., 1.); }"], [g3.FRAGMENT_SHADER, "void main() { gl_FragColor = vec4(1.); }"]]) { const h = g3.createShader(t); g3.shaderSource(h, x); g3.compileShader(h); g3.attachShader(p, h); }
      g3.linkProgram(p); g3.useProgram(p); g3.bindBuffer(g3.ARRAY_BUFFER, g3.createBuffer()); g3.bufferData(g3.ARRAY_BUFFER, new Float32Array(4), g3.STATIC_DRAW); const l = g3.getAttribLocation(p, "a"); g3.enableVertexAttribArray(l); g3.vertexAttribPointer(l, 2, g3.FLOAT, false, 0, 0); while (g3.getError()) {}
      g3.drawArrays(g3.POINTS, first, count); const e = g3.getError(); g3.finish(); r["own canvas, " + name] = "E" + e + "," + g3.getError() + " " + (g3.isContextLost() ? "lost" : "alive"); }
  }
  return out;
})()
