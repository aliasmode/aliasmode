(async () => {
  const cv = document.createElement('canvas'), C = cv.getContext('2d'), G = document.createElement('canvas').getContext('webgl');
  if (G) G.getExtension('WEBGL_debug_renderer_info');
  const exprs = ["screen.width","screen.height","screen.availWidth","screen.availHeight","screen.availTop","screen.colorDepth","screen.isExtended","devicePixelRatio","screenX","screenY","outerWidth","outerHeight","innerWidth","history.length",
    "navigator.hardwareConcurrency","navigator.deviceMemory","navigator.platform","navigator.userAgent","navigator.language","navigator.languages","navigator.maxTouchPoints","navigator.webdriver","navigator.plugins.length","navigator.userAgentData.platform","navigator.connection.rtt","navigator.connection.downlink","navigator.connection.effectiveType","performance.memory.jsHeapSizeLimit",
    ...(G ? ["G.getParameter(G.MAX_TEXTURE_SIZE)","G.getParameter(G.MAX_VERTEX_UNIFORM_VECTORS)","G.getParameter(G.VENDOR)","G.getParameter(G.VERSION)","G.getParameter(37446)","G.getExtension('OES_texture_float')","G.getSupportedExtensions().length","G.getShaderPrecisionFormat(G.FRAGMENT_SHADER,G.HIGH_FLOAT).precision"] : []),
    "C.measureText('mmmmmmmmmmlli').width","matchMedia('(color: 8)').matches","matchMedia('(prefers-color-scheme: dark)').matches","new Date(1e12).getTimezoneOffset()","new Date(1e12).toString().length","Math.sin(0.5)","Math.tan(1.5)","Math.pow(1.1,2.2)","Intl.DateTimeFormat().resolvedOptions().timeZone","screen.orientation.type","navigator.onLine","document.hidden"];
  const mk = (e) => new Function('C', 'G', 'N', 'let t = performance.now(); let x; for (let i = 0; i < N; i++) { x = (' + e + '); } return performance.now() - t;');
  const out = {}, empty = mk('i');
  const best = (f, N) => { let b = Infinity; for (let r = 0; r < 9; r++) b = Math.min(b, f(C, G, N)); return b; };
  for (const e of exprs) { let f; try { f = mk(e); f(C, G, 2000); let N = 4000; while (best(f, N) < 6 && N < 4e6) N *= 3; out[e] = +(((best(f, N) - best(empty, N)) / N) * 1e6).toFixed(1); } catch (x) { out[e] = String(x).slice(0, 40); } }
  return out;
})()
