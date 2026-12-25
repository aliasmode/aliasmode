(async () => {
  const hex = (b, o, n) => Array.from(new Uint8Array(b, o, n)).map(x => x.toString(16).padStart(2, "0")).join("");
  const I = Number("Infinity"), z = Number("0"), n = I - I, o = {};
  const f = new Float32Array(1), u8 = new Uint8Array(f.buffer); f[0] = Infinity; f[0] = f[0] - f[0]; o.fpjs = u8[3];
  for (const T of [Float16Array, Float32Array, Float64Array]) {
    const a = {}, k = T.name.slice(5, 7), s = T.BYTES_PER_ELEMENT, h = t => hex(t.buffer, t.byteOffset, s);
    a.set = (() => { const t = new T(1); t[0] = I - I; return h(t); })();
    a.from = h(T.from([I - I])); a.of = h(T.of(I - I)); a.ctor = h(new T([I - I])); a.ctorDouble = h(new T([I - I, 1.5])); a.ctorHoley = h(new T([I - I, , 1.5])); a.ctorAny = h(new T([I - I, "1"]));
    a.fill = h(new T(1).fill(I - I)); a.with = h(new T(1).with(0, I - I)); a.setArray = (() => { const t = new T(2); t.set([I - I, 1.5]); return h(t); })(); a.setLike = (() => { const t = new T(1); t.set({ length: 1, 0: I - I }); return h(t); })();
    a.map = h(new T(1).map(() => I - I)); a.wide = h(new T(new Float64Array([I - I]))); a.narrow = h(new T(new Float32Array([I - I]))); a.reflect = (() => { const t = new T(1); Reflect.set(t, 0, I - I); return h(t); })();
    a.assign = (() => { const t = new T(1); Object.assign(t, [I - I]); return h(t); })(); a.resizable = (() => { const t = new T(new ArrayBuffer(s, { maxByteLength: 64 })); t[0] = I - I; return h(t); })();
    a.neg = (() => { const t = new T(1); t[0] = -(I - I); return h(t); })(); a.negNaN = (() => { const t = new T(1); t[0] = -NaN; return h(t); })(); a.undef = (() => { const t = new T(1); t[0] = undefined; return h(t); })(); a.hole = (() => { const t = new T(1); t[0] = "x"; return h(t); })();
    // the bits a page made itself must stay
    const own = new Uint8Array(s).fill(0xff), copy = new T(1); copy[0] = new T(own.buffer)[0]; a.copy = h(copy);
    const dv = new DataView(new ArrayBuffer(8)); dv["setFloat" + k](0, I - I); a.view = hex(dv.buffer, 0, s); dv["setFloat" + k](0, I - I, true); a.viewLittle = hex(dv.buffer, 0, s);
    // the same in code that both compilers have optimised
    const hot = new Function("a", "b", "d", "n", "for (let i = 0; i < n; i++) d[i & 3] = a - b"), hotDv = new Function("a", "b", "d", "n", "le", "for (let i = 0; i < n; i++) d.setFloat" + k + "(0, a - b, le)"), own4 = new Function("d", "n", "for (let i = 0; i < n; i++) d[i & 3] = d[(i + 1) & 3]");
    const d = new T(4), e = new DataView(new ArrayBuffer(8)); hot(1, 2.5, d, 1e5); hotDv(1, 2.5, e, 1e5, true); hotDv(1, 2.5, e, 1e5, false); for (let i = 0; i < 40; i++) { hot(1, 2.5, d, 2e4); hotDv(1, 2.5, e, 2e4, i % 2 == 0); own4(d, 2e4); }
    hot(I, I, d, 4); a.hot = h(d); hotDv(I, I, e, 2, false); a.hotView = hex(e.buffer, 0, s); hotDv(I, I, e, 2, true); a.hotViewLittle = hex(e.buffer, 0, s);
    const p = new Uint8Array(d.buffer); p.fill(0xff); own4(d, 4); a.hotCopy = h(d); hot(1, 2.5, d, 4); a.after = d[0]; o[T.name] = a;
  }
  // WebAssembly: type, function, memory, export and code sections by hand
  const F32 = 125, F64 = 124, I32 = 127, I64 = 126, str = s => [s.length, ...[...s].map(c => c.charCodeAt(0))];
  const fns = [["i64", [F64, F64], [I64], [32, 0, 32, 1, 161, 189]], ["i32", [F32, F32], [I32], [32, 0, 32, 1, 147, 188]], ["neg64", [F64, F64], [I64], [32, 0, 32, 1, 161, 154, 189]], ["neg32", [F32, F32], [I32], [32, 0, 32, 1, 147, 140, 188]], ["mem64", [F64, F64], [], [65, 0, 32, 0, 32, 1, 161, 57, 3, 0]], ["mem32", [F32, F32], [], [65, 0, 32, 0, 32, 1, 147, 56, 2, 0]],
    ["div32", [F32, F32], [I32], [32, 0, 32, 1, 149, 188]], ["sqrt32", [F32, F32], [I32], [32, 0, 145, 188]], ["min32", [F32, F32], [I32], [32, 0, 32, 1, 150, 188]], ["load32", [I32, I32], [I32], [32, 0, 190, 188]], ["demote", [F64, F64], [I32], [32, 0, 32, 1, 161, 182, 188]], ["const32", [I32, I32], [I32], [67, 0, 0, 128, 127, 67, 0, 0, 128, 127, 147, 188]], ["id64", [F64, F64], [F64], [32, 0, 32, 1, 161]], ["simd32", [F32, F32], [I32], [32, 0, 253, 19, 32, 1, 253, 19, 253, 229, 1, 253, 27, 0]]];
  const sec = (id, items) => { const b = [items.length, ...items.flat()]; const l = []; let v = b.length; do { l.push((v & 127) | (v > 127 ? 128 : 0)); v >>= 7; } while (v); return [id, ...l, ...b]; };
  const w = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, ...sec(1, fns.map(([, p, r]) => [96, p.length, ...p, r.length, ...r])), ...sec(3, fns.map((_, i) => [i])), ...sec(5, [[0, 1]]), ...sec(7, [...fns.map(([k], i) => [...str(k), 0, i]), [...str("m"), 2, 0]]), ...sec(10, fns.map(([, , , c]) => [c.length + 2, 0, ...c, 11]))]);
  const wasm = x => { const r = {}, h = v => (typeof v === "bigint" ? BigInt.asUintN(64, v) : v >>> 0).toString(16);
    for (const k of ["i64", "i32", "neg64", "neg32", "div32", "min32", "demote", "const32", "simd32"]) r[k] = h(x[k](k === "div32" ? 0 : k === "min32" ? NaN : I, k === "div32" ? 0 : k === "min32" ? 1 : I));
    r.sqrt32 = h(x.sqrt32(-1, 0)); r.load32 = h(x.load32(0xffc00000 | 0, 0)); x.mem64(I, I); r.mem64 = hex(x.m.buffer, 0, 8); x.mem32(I, I); r.mem32 = hex(x.m.buffer, 0, 4); r.toJs = (() => { const t = new Float64Array(1); t[0] = x.id64(I, I); return hex(t.buffer, 0, 8); })(); return r; };
  try { const x = (await WebAssembly.instantiate(w)).instance.exports; o.wasm = wasm(x);
    for (let i = 0; i < 3e5; i++) { x.i64(1, i); x.i32(1, i); x.neg64(1, i); x.neg32(1, i); x.div32(1, 3); x.min32(1, 2); x.demote(1, 2); x.const32(0, 0); x.simd32(1, 2); x.sqrt32(4, 0); x.load32(5, 0); x.mem64(1, 2); x.mem32(1, 2); x.id64(1, 2); }
    await new Promise(r => setTimeout(r, 300)); o.wasmHot = wasm(x); } catch (x) { o.wasm = String(x).slice(0, 200); }
  // numbers that a browser interface hands on
  try { o.matrix = hex(new DOMMatrix([n, 0, 0, 1, 0, 0]).toFloat32Array().buffer, 0, 4) + " " + hex(new DOMMatrix([n, 0, 0, 1, 0, 0]).toFloat64Array().buffer, 0, 8); } catch (x) { o.matrix = String(x); }
  try { const c = new OfflineAudioContext(1, 128, 44100), b = c.createBuffer(1, 2, 44100); b.getChannelData(0)[0] = n; o.audio = hex(b.getChannelData(0).buffer, 0, 4); } catch (x) { o.audio = String(x); }
  return o;
})()
