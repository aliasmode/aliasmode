(async () => {
  const o = {}, med = (a) => a.sort((x, y) => x - y)[a.length >> 1];
  const c = document.createElement("canvas"); c.width = c.height = 1024; const g = c.getContext("webgl"); if (!g) return { none: 1 };
  const x = g.getExtension("WEBGL_debug_renderer_info"); o.card = g.getParameter(x ? x.UNMASKED_RENDERER_WEBGL : g.RENDERER);
  const mk = (t, s) => { const h = g.createShader(t); g.shaderSource(h, s); g.compileShader(h); return h; };
  const prog = (fs) => { const p = g.createProgram(); g.attachShader(p, mk(g.VERTEX_SHADER, "attribute vec2 p;void main(){gl_Position=vec4(p,0,1);}")); g.attachShader(p, mk(g.FRAGMENT_SHADER, fs)); g.linkProgram(p); g.useProgram(p); return p; };
  g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer()); g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), g.STATIC_DRAW); g.enableVertexAttribArray(0); g.vertexAttribPointer(0, 2, g.FLOAT, false, 0, 0);
  const px = new Uint8Array(4), time = (f, n = 7) => { const a = []; for (let i = 0; i < n; i++) { const s = performance.now(); f(); g.readPixels(0, 0, 1, 1, g.RGBA, g.UNSIGNED_BYTE, px); a.push(performance.now() - s); } return +med(a).toFixed(1); };
  prog("precision highp float;void main(){vec2 v=gl_FragCoord.xy/1024.;float s=0.;for(int i=0;i<200;i++){s+=sin(v.x*float(i))*cos(v.y+s);v=v.yx*1.01+.1;}gl_FragColor=vec4(s,v,1);}");
  time(() => g.drawArrays(g.TRIANGLES, 0, 3), 3); o["sines 200 x 1 Mpx ms"] = time(() => g.drawArrays(g.TRIANGLES, 0, 3));
  prog("precision mediump float;void main(){gl_FragColor=vec4(.1);}"); g.enable(g.BLEND); g.blendFunc(g.ONE, g.ONE);
  time(() => g.drawArrays(g.TRIANGLES, 0, 3), 3); o["blend 200 x 1 Mpx ms"] = time(() => { for (let i = 0; i < 200; i++) g.drawArrays(g.TRIANGLES, 0, 3); }, 3);
  o.empty = time(() => {}); return o;
})()
