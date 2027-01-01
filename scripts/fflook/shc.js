(async () => {
  const KEY = 7102, N = 8;
  const c = document.createElement('canvas'); c.width = c.height = 8; document.body.appendChild(c);
  const g = c.getContext('webgl2') || c.getContext('webgl'); if (!g) return { none: 1 };
  const vs = 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);gl_PointSize=8.;}';
  const fs = (k) => { let r = (k * 2654435761) >>> 0; const f = () => { r = (Math.imul(r, 1664525) + 1013904223) >>> 0; return ((r >>> 8) / 16777216 + 0.1).toFixed(6); };
    let s = 'precision highp float;uniform vec4 u;void main(){vec4 a=gl_FragCoord*u;';
    for (let i = 0; i < 24; i++) s += `a=${i % 3 ? 'sin' : 'fract'}(a.yzwx*${f()}+vec4(${f()},${f()},${f()},u.${'xyzw'[i % 4]}))+a*${f()};if(a.x>${f()})a.y+=cos(a.z*${f()});`;
    return s + 'gl_FragColor=fract(a);}'; };
  const px = new Uint8Array(4);
  const one = (k) => { const t = performance.now(); const p = g.createProgram(); for (const [y, s] of [[g.VERTEX_SHADER, vs], [g.FRAGMENT_SHADER, fs(k)]]) { const h = g.createShader(y); g.shaderSource(h, s); g.compileShader(h); g.attachShader(p, h); }
    g.linkProgram(p); if (!g.getProgramParameter(p, g.LINK_STATUS)) return -1; const t1 = performance.now(); g.useProgram(p); g.uniform4f(g.getUniformLocation(p, 'u'), .1, .2, .3, .4); g.drawArrays(g.POINTS, 0, 1); g.readPixels(0, 0, 1, 1, g.RGBA, g.UNSIGNED_BYTE, px); const t2 = performance.now(); return [t1 - t, t2 - t1]; };
  one(1 + (Math.random() * 1e9 | 0)); one(1 + (Math.random() * 1e9 | 0));
  const a = [], b = [];
  for (let i = 0; i < N; i++) { b.push(one(1e9 + (Math.random() * 1e9 | 0))); a.push(one(KEY * 100 + i)); await new Promise(r => setTimeout(r, 60)); }
  const med = (x) => x.sort((p, q) => p - q)[x.length >> 1];
  const f = (x, j) => +med(x.map(v => v[j])).toFixed(1);
  return { seenLink: f(a, 0), newLink: f(b, 0), seenDraw: f(a, 1), newDraw: f(b, 1), seen: a.map(v => Math.round(v[0] + v[1])).join(), fresh: b.map(v => Math.round(v[0] + v[1])).join() };
})()
