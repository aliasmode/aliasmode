(async () => {
  // Vector operations whose result WebAssembly leaves to the processor, and the sign of NaN in vectors: the first 32-bit lanes of each result.
  const lanes = (T, ...v) => [0xfd, 0x0c, ...new Uint8Array(T.of(...v, ...Array(16 / T.BYTES_PER_ELEMENT - v.length).fill(v.at(-1))).buffer)];
  const F = Float32Array, D = Float64Array, B = Uint8Array, H = Int16Array, W = Uint32Array, op = (n) => [0xfd, ...(n > 127 ? [n & 127 | 128, n >> 7] : [n])];
  const cases = {
    swizzle: [...lanes(B, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16), ...lanes(B, 0, 15, 16, 130), ...op(0x100)],
    truncS: [...lanes(F, 1e10, -1e10, NaN, 2.5), ...op(0x101)], truncU: [...lanes(F, 1e10, -1, NaN, 3e9), ...op(0x102)],
    trunc64S: [...lanes(D, 1e10, NaN), ...op(0x103)], trunc64U: [...lanes(D, 1e10, -1), ...op(0x104)],
    madd: [...lanes(F, 1 + 2 ** -12), ...lanes(F, 1 + 2 ** -12), ...lanes(F, -1), ...op(0x105)],
    select8: [...lanes(W, 0xffffffff), ...lanes(W, 0), ...lanes(W, 0x0f8001f0), ...op(0x109)], select32: [...lanes(W, 0xffffffff), ...lanes(W, 0), ...lanes(W, 0x0f8001f0, 0x80000000), ...op(0x10b)],
    min: [...lanes(F, 0, -0, NaN, 1), ...lanes(F, -0, 0, 1, NaN), ...op(0x10d)], max: [...lanes(F, 0, -0, NaN, 1), ...lanes(F, -0, 0, 1, NaN), ...op(0x10e)],
    q15: [...lanes(H, -32768), ...lanes(H, -32768), ...op(0x111)], dot8: [...lanes(B, 128, 128, 127, 127), ...lanes(B, 128, 255, 127, 200), ...op(0x112)],
    dot32: [...lanes(B, 128, 128, 127, 127), ...lanes(B, 128, 255, 127, 200), ...lanes(W, 1), ...op(0x113)],
    sub32: [...lanes(F, Infinity, 1, -Infinity, 0), ...lanes(F, Infinity, 1, -Infinity, 0), ...op(0xe5)], mul64: [...lanes(D, 0, Infinity), ...lanes(D, Infinity, 0), ...op(0xf2)],
    sqrt32: [...lanes(F, -1, 4), ...op(0xe3)], min32: [...lanes(F, NaN, 1), ...lanes(F, 1, NaN), ...op(0xe8)], add32: [...lanes(F, Infinity), ...lanes(F, -Infinity), ...op(0xe4)],
  }, names = Object.keys(cases), out = {};
  const leb = (n) => { const l = []; do { l.push(n & 127 | (n > 127 ? 128 : 0)); n >>= 7; } while (n); return l; }, sec = (id, items) => { const b = [...leb(items.length), ...items.flat()]; return [id, ...leb(b.length), ...b]; };
  const fns = names.flatMap((k) => [0, 1, 2, 3].map((lane) => { const b = [0, ...cases[k], 0xfd, 0x1b, lane, 0x0b]; return [...leb(b.length), ...b]; }));
  try {
    const module = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, ...sec(1, [[96, 0, 1, 127]]), ...sec(3, fns.map(() => [0])), ...sec(7, fns.map((_, i) => { const s = names[i >> 2] + (i & 3); return [s.length, ...[...s].map((c) => c.charCodeAt(0)), 0, ...leb(i)]; })), ...sec(10, fns)]);
    const x = (await WebAssembly.instantiate(module)).instance.exports, read = (k) => [0, 1, 2, 3].map((i) => (x[k + i]() >>> 0).toString(16).padStart(8, "0")).join(" ");
    for (const k of names) { const cold = read(k); for (let i = 0; i < 3e4; i++) x[k + "0"]() , x[k + "1"](), x[k + "2"](), x[k + "3"](); const hot = read(k); out[k] = cold === hot ? cold : cold + " | " + hot; }
  } catch (e) { out.error = String(e); }
  return out;
})()
