(async () => {
  if (!navigator.gpu) return { none: 'no gpu' }; const ad = await navigator.gpu.requestAdapter(); if (!ad) return { none: 'no adapter' }; const d = await ad.requestDevice();
  const KEY = 8102, N = 10; const now = () => performance.now();
  const src = (k) => { let r = (k * 2654435761) >>> 0; const f = () => { r = (Math.imul(r, 1664525) + 1013904223) >>> 0; return ((r >>> 8) / 16777216 + 0.1).toFixed(6); };
    let s = '@group(0) @binding(0) var<storage,read_write> o: array<vec4f>; @compute @workgroup_size(1) fn main(@builtin(global_invocation_id) id: vec3u){ var a = o[id.x] + vec4f(f32(id.x));';
    for (let i = 0; i < 24; i++) s += `a=${i % 3 ? 'sin' : 'fract'}(a.yzwx*${f()}+vec4f(${f()},${f()},${f()},${f()}))+a*${f()};if(a.x>${f()}){a.y+=cos(a.z*${f()});}`;
    return s + 'o[id.x]=fract(a);}'; };
  const b = d.createBuffer({ size: 256, usage: GPUBufferUsage.STORAGE });
  const one = async (k) => { const t = now(); const p = await d.createComputePipelineAsync({ layout: 'auto', compute: { module: d.createShaderModule({ code: src(k) }), entryPoint: 'main' } }); const t1 = now(); const e = d.createCommandEncoder(); const q = e.beginComputePass(); q.setPipeline(p); q.setBindGroup(0, d.createBindGroup({ layout: p.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: b } }] })); q.dispatchWorkgroups(1); q.end(); d.queue.submit([e.finish()]); await d.queue.onSubmittedWorkDone(); return [t1 - t, now() - t1]; };
  const rnd = () => 1e9 + (Math.random() * 1e9 | 0); await one(rnd()); await one(rnd());
  const x = [], y = []; for (let i = 0; i < N; i++) { y.push(await one(rnd())); x.push(await one(KEY * 100 + i)); await new Promise(r => setTimeout(r, 40)); }
  const med = (v, j) => +v.map(q => q[j]).sort((p, q) => p - q)[v.length >> 1].toFixed(1);
  return { seenPipe: med(x, 0), newPipe: med(y, 0), seenRun: med(x, 1), newRun: med(y, 1), seen: x.map(v => Math.round(v[0] + v[1])).join(), fresh: y.map(v => Math.round(v[0] + v[1])).join(), ad: ad.info.vendor + ' ' + ad.info.architecture + ' ' + ad.info.isFallbackAdapter };
})()
