(async () => {
  const o = {}, G = 1073741824; o.memory = navigator.deviceMemory;
  let a = [], n = 0, why = "cap", slow = 0;
  for (; n < 48; n++) { const s = performance.now(); try { a.push(new ArrayBuffer(G)); } catch (e) { why = e.name + ": " + e.message; break; } const d = performance.now() - s; if (d > 150 && ++slow > 1) { why = "slow"; break; } }
  o.buffers = n + " GB, " + why; a = null; await new Promise((r) => setTimeout(r, 300));
  let m = []; n = 0; why = "cap"; slow = 0;
  for (; n < 24; n++) { const s = performance.now(); try { m.push(new WebAssembly.Memory({ initial: 32768, maximum: 32768 })); } catch (e) { why = e.name + ": " + e.message; break; } if (performance.now() - s > 150 && ++slow > 1) { why = "slow"; break; } }
  o.wasm = n * 2 + " GB, " + why; m = null;
  return o;
})()
