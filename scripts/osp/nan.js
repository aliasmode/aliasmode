(async () => {
  const bits = v => { const f = new Float64Array(1), u = new Uint32Array(f.buffer); f[0] = v; return u[1].toString(16); };
  const f32 = v => { const f = new Float32Array(1), u = new Uint32Array(f.buffer); f[0] = v; return u[0].toString(16); };
  const o = {}; const f = new Float32Array(1), u8 = new Uint8Array(f.buffer); f[0] = Infinity; f[0] = f[0] - f[0]; o.fpjs = u8[3];
  const I = Number("Infinity"), z = Number("0");
  const cases = { sub: () => I - I, mul: () => z * I, div: () => z / z, sqrt: () => Math.sqrt(-1 - z), log: () => Math.log(-1 - z), sin: () => Math.sin(I), cos: () => Math.cos(I), tan: () => Math.tan(I), acos: () => Math.acos(2 + z), asin: () => Math.asin(2 + z), acosh: () => Math.acosh(z), atanh: () => Math.atanh(2 + z), log2: () => Math.log2(-1 - z), log10: () => Math.log10(-1 - z), log1p: () => Math.log1p(-2 - z), pow: () => Math.pow(-1 - z, 0.5), mod: () => 1 % z, mod2: () => (I % 2), parse: () => parseFloat("x"), num: () => Number("x"), nan: () => NaN, neg: () => -NaN, negsub: () => -(I - I), undef: () => +undefined, date: () => +new Date(NaN), max: () => Math.max(NaN, 1), round: () => Math.fround(I - I), abs: () => Math.abs(I - I), addnan: () => NaN + 1, addneg: () => (-NaN) + 1, subnan: () => 1 - NaN };
  for (const [k, c] of Object.entries(cases)) o[k] = bits(c()) + " " + f32(c());
  // the same in code the compilers have optimised
  const hot = (a, b, d, n) => { for (let i = 0; i < n; i++) d[i & 3] = a - b; }; const d = new Float64Array(4), e = new Float32Array(4); hot(1, 2, d, 1e5); hot(1, 2, e, 1e5); for (let k = 0; k < 60; k++) { hot(1, 2, d, 1e4); hot(1, 2, e, 1e4); } hot(I, I, d, 4); hot(I, I, e, 4);
  o.hot = new Uint32Array(d.buffer)[1].toString(16) + " " + new Uint32Array(e.buffer)[0].toString(16);
  const dv = new DataView(new ArrayBuffer(8)); dv.setFloat64(0, I - I); o.view = dv.getUint8(0).toString(16); dv.setFloat32(0, I - I); o.view += " " + dv.getUint8(0).toString(16);
  o.from = new Uint32Array(Float64Array.from([I - I]).buffer)[1].toString(16) + " " + new Uint32Array(new Float64Array([I - I, 1]).buffer)[1].toString(16) + " " + new Uint32Array(new Float64Array(2).fill(I - I).buffer)[1].toString(16);
  try { const w = new Uint8Array([0,97,115,109,1,0,0,0,1,12,2,96,2,124,124,1,126,96,1,123,1,123,3,2,1,0,7,5,1,1,102,0,0,10,10,1,8,0,32,0,32,1,161,189,11]); const m = await WebAssembly.instantiate(w); o.wasm = m.instance.exports.f(I, I).toString(16); } catch (x) { o.wasm = String(x).slice(0, 60); }
  return o;
})()
