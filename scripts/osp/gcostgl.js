(async () => {
  const cv = document.createElement('canvas'), C = cv.getContext('2d'), G = document.createElement('canvas').getContext('webgl2');
  if (G) G.getExtension('WEBGL_debug_renderer_info');
  const exprs = ["G.getParameter(G.MAX_TEXTURE_SIZE)","G.getParameter(G.MAX_VERTEX_UNIFORM_VECTORS)","G.getParameter(G.VENDOR)","G.getParameter(G.VERSION)","G.getParameter(G.SHADING_LANGUAGE_VERSION)","G.getParameter(37445)","G.getParameter(37446)","G.getExtension('OES_texture_float')","G.getSupportedExtensions().length","G.getShaderPrecisionFormat(G.FRAGMENT_SHADER,G.HIGH_FLOAT).precision","G.getParameter(G.ALIASED_LINE_WIDTH_RANGE)[1]","G.getContextAttributes().alpha","screen.orientation.type"];
  const mk = (e) => new Function('C', 'G', 'N', 'let t = performance.now(); let x; for (let i = 0; i < N; i++) { x = (' + e + '); } return performance.now() - t;');
  const out = {}, empty = mk('i');
  const best = (f, N) => { let b = Infinity; for (let r = 0; r < 5; r++) b = Math.min(b, f(C, G, N)); return b; };
  for (const e of exprs) { let f; try { f = mk(e); f(C, G, 30); let N = 60; while (best(f, N) < 4 && N < 4e6) N *= 4; out[e] = +(((best(f, N) - best(empty, N)) / N) * 1e6).toFixed(1); } catch (x) { out[e] = String(x).slice(0, 40); } }
  return out;
})()
