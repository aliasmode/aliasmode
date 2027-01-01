(async () => {
  const o = {}, r = (v) => Math.round(v * 10) / 10, now = () => performance.now(), waits = [1, 5, 10, 20, 33, 50, 100], med = (a) => { const s = [...a].sort((x, y) => x - y); return r(s[s.length >> 1]) + " (" + r(s[0]) + " to " + r(s[s.length - 1]) + ")"; };
  const each = async (name, one, list = waits, n = 15) => { for (const d of list) { const a = []; for (let i = 0; i < n; i++) { const t = now(); try { await one(d); } catch (e) { o[name + " " + d] = (e.name + ": " + e.message).slice(0, 80); break; } a.push(now() - t); } if (a.length === n) o[name + " " + d] = med(a); } };
  const src = `onmessage = (e) => { const [kind, waits, n] = e.data, out = {}; try { const m = new WebAssembly.Memory({ shared: true, initial: 1, maximum: 1 }), a = new Int32Array(m.buffer);
    const go = async () => { let f = null; if (kind === "wasm") { const b = new Uint8Array([0,97,115,109,1,0,0,0,1,7,1,96,2,127,126,1,127,2,9,1,1,109,1,109,2,3,1,1,3,2,1,0,7,5,1,1,119,0,0,10,14,1,12,0,32,0,65,0,32,1,254,1,2,0,11]); f = new WebAssembly.Instance(new WebAssembly.Module(b), { m: { m } }).exports.w; }
      for (const d of waits) { const l = []; for (let i = 0; i < n; i++) { const t = performance.now(); if (kind === "atomics") Atomics.wait(a, 0, 0, d); else if (kind === "wasm") f(0, BigInt(d * 1e6)); else if (kind === "async") await Atomics.waitAsync(a, 0, 0, d).value; else if (kind === "timeout") await new Promise((q) => setTimeout(q, d)); l.push(performance.now() - t); } out[d] = l; } postMessage(out); }; go().catch((x) => postMessage(x.name + ": " + x.message)); } catch (x) { postMessage(x.name + ": " + x.message); } };`;
  const url = URL.createObjectURL(new Blob([src]));
  for (const kind of ["atomics", "wasm", "async", "timeout"]) { const w = new Worker(url); const v = await new Promise((q) => { w.onmessage = (e) => q(e.data); w.onerror = (e) => q("error " + e.message); w.postMessage([kind, waits, 15]); setTimeout(() => q("late"), 9000); }); w.terminate(); if (typeof v === "string") o["worker " + kind] = v; else for (const d in v) o["worker " + kind + " " + d] = med(v[d]); }
  await each("xhr timeout", (d) => new Promise((q) => { const x = new XMLHttpRequest(); x.open("GET", "http://10.255.255.1/"); x.timeout = d; x.ontimeout = q; x.onerror = q; x.send(); }), [5, 20, 50]);
  await each("idle", (d) => new Promise((q) => { const e = now() + 100; requestIdleCallback(q, { timeout: d }); }), [5, 20], 10);
  await each("animation", (d) => document.documentElement.animate([{ opacity: 1 }, { opacity: 1 }], d).finished, [5, 20, 50], 8);
  await each("interval", (d) => new Promise((q) => { let n = 0; const id = setInterval(() => { if (++n === 4) { clearInterval(id); q(); } }, d); }), [5, 10, 20, 50], 6);
  if (window.scheduler && scheduler.postTask) await each("post", (d) => scheduler.postTask(() => 0, { delay: d }), [1, 20, 50], 8);
  return o;
})()
