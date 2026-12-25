(async () => {
  const lanes = (T, ...v) => [0xfd, 0x0c, ...new Uint8Array(T.of(...v, ...Array(16 / T.BYTES_PER_ELEMENT - v.length).fill(v.at(-1))).buffer)];
  const F = Float32Array, D = Float64Array, B = Uint8Array, H = Int16Array, W = Uint32Array, op = (n) => [0xfd, n & 127 | 128, n >> 7];
  const cases = {
    swizzle: [...lanes(B, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16), ...lanes(B, 0, 15, 16, 130), ...op(0x100)],
    truncate: [...lanes(F, 1e10, -1e10, NaN, 2.5), ...op(0x101)], unsigned: [...lanes(F, 1e10, -1, NaN, 3e9), ...op(0x102)],
    truncate64: [...lanes(D, 1e10, NaN), ...op(0x103)], unsigned64: [...lanes(D, 1e10, -1), ...op(0x104)],
    select8: [...lanes(W, 0xffffffff), ...lanes(W, 0), ...lanes(W, 0x0f8001f0), ...op(0x109)],
    select32: [...lanes(W, 0xffffffff), ...lanes(W, 0), ...lanes(W, 0x0f8001f0, 0x80000000), ...op(0x10b)],
    min: [...lanes(F, 0, -0, NaN, 1), ...lanes(F, -0, 0, 1, NaN), ...op(0x10d)], max: [...lanes(F, 0, -0, NaN, 1), ...lanes(F, -0, 0, 1, NaN), ...op(0x10e)],
    multiply: [...lanes(H, -32768), ...lanes(H, -32768), ...op(0x111)], sub: [...lanes(F, Infinity, 1), ...lanes(F, Infinity, 1), ...op(0xe5)],
    mul64: [...lanes(D, 0, Infinity), ...lanes(D, Infinity, 0), ...op(0xf2)], sqrt: [...lanes(F, -1, 4), ...op(0xe3)], strict: [...lanes(F, NaN, 1), ...lanes(F, 1, 2), ...op(0xe8)],
  }, names = Object.keys(cases), leb = (n) => n > 127 ? [n & 127 | 128, ...leb(n >> 7)] : [n];
  const section = (id, items) => { const b = [...leb(items.length), ...items.flat()]; return [id, ...leb(b.length), ...b]; };
  const code = names.flatMap((k) => [0, 1, 2, 3].map((lane) => { const b = [0, ...cases[k], 0xfd, 0x1b, lane, 0x0b]; return [...leb(b.length), ...b]; }));
  const exported = names.flatMap((k, i) => [0, 1, 2, 3].map((lane) => [k.length + 1, ...[...k + lane].map((c) => c.charCodeAt(0)), 0, ...leb(i * 4 + lane)]));
  const {exports} = (await WebAssembly.instantiate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0,
    ...section(1, [[96, 0, 1, 127]]), ...section(3, code.map(() => [0])), ...section(7, exported), ...section(10, code)]))).instance;
  const read = () => Object.fromEntries(names.map((k) => [k, [0, 1, 2, 3].map((lane) => (exports[k + lane]() >>> 0).toString(16)).join(" ")]));
  const cold = read(); for (let i = 0; i < 2e4; i++) for (const k in exports) exports[k]();
  const {architecture} = await navigator.userAgentData.getHighEntropyValues(["architecture"]);
  return [architecture, cold, read()];
})()