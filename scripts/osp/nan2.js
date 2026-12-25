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
  // every operation that can give NaN: cold, optimised, and with constants that a compiler works out itself
  { const u = new Uint32Array(2), d = new Float64Array(u.buffer), bits = () => (u[1] >>> 0).toString(16).padStart(8, "0") + (u[0] >>> 0).toString(16).padStart(8, "0"), r = {};
    const ops = { sub: ["a - b", I, I, 3, 1], add: ["a + b", I, -I, 3, 1.5], mul: ["a * b", 0, I, 3, 1.5], div: ["a / b", 0, 0, 3, 1.5], divInf: ["a / b", I, I, 3, 1.5], mod: ["a % b", I, 2, 3.5, 2], mod0: ["a % b", 1, 0, 3.5, 2], sqrt: ["Math.sqrt(a)", -1, 0, 3.5, 2], pow: ["Math.pow(a, b)", -1, 0.5, 3.5, 2], pow2: ["a ** b", 1, I, 3.5, 2],
      max: ["Math.max(a, b)", NaN, 1, 3.5, 2], max2: ["Math.max(a, b)", 1, NaN, 3.5, 2], min: ["Math.min(a, b)", NaN, 1, 3.5, 2], min2: ["Math.min(a, b)", 1, NaN, 3.5, 2], max3: ["Math.max(a, b)", n, 1, 3.5, 2], max4: ["Math.max(a, b)", -NaN, 1, 3.5, 2], neg: ["-a", NaN, 0, 3.5, 2], negsub: ["-(a - b)", I, I, 3.5, 2], negadd: ["-a + b", NaN, 1, 3.5, 2], subnan: ["b - a", NaN, 1, 3.5, 2], abs: ["Math.abs(a - b)", I, I, 3.5, 2], fround: ["Math.fround(a - b)", I, I, 3.5, 2], frsub: ["Math.fround(Math.fround(a) - Math.fround(b))", I, I, 3.5, 2],
      floor: ["Math.floor(a - b)", I, I, 3.5, 2.25], round: ["Math.round(a - b)", I, I, 3.5, 2.25], trunc: ["Math.trunc(a - b)", I, I, 3.5, 2.25], sin: ["Math.sin(a)", I, 0, 3.5, 2], cos: ["Math.cos(a)", I, 0, 3.5, 2], log: ["Math.log(a)", -1, 0, 3.5, 2], acos: ["Math.acos(a)", 2, 0, 0.5, 2], asin: ["Math.asin(a)", 2, 0, 0.5, 2], atanh: ["Math.atanh(a)", 2, 0, 0.5, 2], acosh: ["Math.acosh(a)", 0, 0, 1.5, 2], hypot: ["Math.hypot(a, b)", NaN, 1, 1.5, 2], cbrt: ["Math.cbrt(a)", n, 0, 1.5, 2], exp: ["Math.exp(a)", n, 0, 1.5, 2], atan2: ["Math.atan2(a, b)", n, 1, 1.5, 2], sign: ["Math.sign(a)", n, 0, 1.5, 2], undef: ["+a", undefined, 0, 1.5, 2], text: ["+a", "x", 0, 1.5, 2], inc: ["(a -= b, a++, a)", I, I, 1.5, 2], sum: ["a - b + (b - a)", I, I, 1.5, 2] };
    const lit = v => v === undefined ? "undefined" : typeof v === "string" ? JSON.stringify(v) : Object.is(v, NaN) ? "NaN" : v < 0 ? "(" + v + ")" : String(v);
    for (const [k, [x, a, b, c, e]] of Object.entries(ops)) {
      const cold = new Function("a", "b", "d", "d[0] = " + x), hot = new Function("a", "b", "d", "n", "for (let i = 0; i < n; i++) { d[0] = " + x + "; }"), num = new Function("a", "b", "return " + x);
      const fixed = new Function("d", "n", "for (let i = 0; i < n; i++) { d[0] = " + x.replace(/\b[ab]\b/g, m => lit(m === "a" ? a : b)).replace(/\((\S+) -= .*/, m => "(() => { let q = Infinity; q -= Infinity; q++; return q; })()") + "; }");
      cold(a, b, d); r[k] = bits(); for (let i = 0; i < 25; i++) hot(c, e, d, 2e4); hot(a, b, d, 1); r[k] += " " + bits(); for (let i = 0; i < 25; i++) hot(c, e, d, 2e4), hot(a, b, d, 200); r[k] += " " + bits();
      d[0] = num(a, b); r[k] += " " + bits(); fixed(d, 1); r[k] += " " + bits(); for (let i = 0; i < 25; i++) fixed(d, 2e4); r[k] += " " + bits();
    }
    o.op = r; }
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
