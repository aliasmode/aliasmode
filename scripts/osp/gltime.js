(async () => {
  const out = {}; const sleep = (n) => new Promise((r) => setTimeout(r, n));
  for (const kind of ["webgl", "webgl2"]) {
    const c = document.createElement("canvas"), gl = c.getContext(kind), o = out[kind] = {}; if (!gl) { o.none = true; continue; }
    const two = kind === "webgl2", e = gl.getExtension(two ? "EXT_disjoint_timer_query_webgl2" : "EXT_disjoint_timer_query"); if (!e) { o.extension = null; continue; }
    const d = gl.getExtension("WEBGL_debug_renderer_info"); o.card = d && gl.getParameter(d.UNMASKED_RENDERER_WEBGL);
    const ask = (t, p) => two ? gl.getQuery(t, p) : e.getQueryEXT(t, p), res = (q, p) => two ? gl.getQueryParameter(q, p) : e.getQueryObjectEXT(q, p), mk = () => two ? gl.createQuery() : e.createQueryEXT();
    o.bits = { timestamp: ask(e.TIMESTAMP_EXT, e.QUERY_COUNTER_BITS_EXT), elapsed: ask(e.TIME_ELAPSED_EXT, e.QUERY_COUNTER_BITS_EXT) };
    o.now = gl.getParameter(e.TIMESTAMP_EXT); o.disjoint = gl.getParameter(e.GPU_DISJOINT_EXT);
    const q = mk(); e.queryCounterEXT(q, e.TIMESTAMP_EXT); gl.flush(); const wall = performance.timeOrigin + performance.now(); let n = 0; while (!res(q, two ? gl.QUERY_RESULT_AVAILABLE : e.QUERY_RESULT_AVAILABLE_EXT) && n++ < 40) await sleep(25);
    o.stamp = res(q, two ? gl.QUERY_RESULT : e.QUERY_RESULT_EXT); o.origin = o.stamp ? new Date(wall - o.stamp / 1e6).toISOString() : null; o.waits = n;
    const b = mk(); two ? gl.beginQuery(e.TIME_ELAPSED_EXT, b) : e.beginQueryEXT(e.TIME_ELAPSED_EXT, b); gl.clear(16384); two ? gl.endQuery(e.TIME_ELAPSED_EXT) : e.endQueryEXT(e.TIME_ELAPSED_EXT); gl.flush(); n = 0; while (!res(b, two ? gl.QUERY_RESULT_AVAILABLE : e.QUERY_RESULT_AVAILABLE_EXT) && n++ < 40) await sleep(25); o.elapsed = res(b, two ? gl.QUERY_RESULT : e.QUERY_RESULT_EXT); o.error = gl.getError();
  }
  return out;
})()
