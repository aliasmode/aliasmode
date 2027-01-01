(async () => {
  const src = `onmessage = async () => {
    const cell = new Int32Array(new WebAssembly.Memory({initial: 1, maximum: 1, shared: true}).buffer);
    const out = {}, phases = {};
    for (const ms of [0.5, 1, 2, 5, 10, 15, 16, 20, 33, 50]) {
      out[ms] = []; phases[ms] = [];
      for (let i = 0; i < 10; i++) {
        const until = performance.now() + (i * 7.3) % 16; while (performance.now() < until);
        const a = performance.now(); Atomics.wait(cell, 0, 0, ms); const b = performance.now();
        out[ms].push(+(b - a).toFixed(1)); phases[ms].push(+(b % 15.625).toFixed(1));
      }
    }
    postMessage({out, phases});
  }`;
  const worker = new Worker(URL.createObjectURL(new Blob([src])));
  return await new Promise((ok) => { worker.onmessage = (e) => ok(e.data); worker.onerror = (e) => ok('error ' + e.message); worker.postMessage(0); });
})()
