(async () => {
  // WebGPU: where a shape lands, unit 1/256 pixel
  const a = await navigator.gpu?.requestAdapter().catch(() => null); if (!a) return { none: 1 };
  const D = await a.requestDevice(), out = { card: a.info.vendor + " " + a.info.architecture }, W = 256;
  const m = D.createShaderModule({ code: `struct O { @builtin(position) p: vec4f, @location(0) v: vec2f }; @vertex fn vs(@location(0) a: vec2f) -> O { var o: O; o.v = a; o.p = vec4f(a.x / 128.0 - 1.0, 1.0 - a.y / 128.0, 0.0, 1.0); return o; } @fragment fn fs(i: O) -> @location(0) vec4f { return vec4f(i.v - i.p.xy, 1.0, 1.0); }` });
  const p = D.createRenderPipeline({ layout: "auto", vertex: { module: m, entryPoint: "vs", buffers: [{ arrayStride: 8, attributes: [{ shaderLocation: 0, offset: 0, format: "float32x2" }] }] }, fragment: { module: m, entryPoint: "fs", targets: [{ format: "rgba32float" }] }, primitive: { topology: "triangle-list" } });
  const t = D.createTexture({ size: [W, W], format: "rgba32float", usage: 17 });
  const draw = async (pts) => { const b = D.createBuffer({ size: pts.length * 4, usage: 40 }), r = D.createBuffer({ size: W * W * 16, usage: 9 }); D.queue.writeBuffer(b, 0, new Float32Array(pts)); const e = D.createCommandEncoder(), q = e.beginRenderPass({ colorAttachments: [{ view: t.createView(), loadOp: "clear", storeOp: "store", clearValue: [0, 0, 0, 0] }] }); q.setPipeline(p); q.setVertexBuffer(0, b); q.draw(pts.length / 2); q.end(); e.copyTextureToBuffer({ texture: t }, { buffer: r, bytesPerRow: W * 16 }, [W, W]); D.queue.submit([e.finish()]); await r.mapAsync(1); const d = new Float32Array(r.getMappedRange()); let n = 0, x = 0, y = 0; for (let i = 0; i < d.length; i += 4) if (d[i + 3]) { n++; x = Math.max(x, Math.abs(d[i])); y = Math.max(y, Math.abs(d[i + 1])); } return [n, +(x * 256).toFixed(2), +(y * 256).toFixed(2)]; };
  for (const f of [0, 0.125, 0.25, 0.5, 0.75, 0.875]) { const s = 16 + f, z = 200 + f; out["square " + f] = await draw([s, s, z, s, s, z, s, z, z, s, z, z]); }
  out["triangle whole"] = await draw([16, 16, 200, 16, 16, 200]); out["triangle odd"] = await draw([16.25, 16.25, 200.25, 16.25, 16.25, 200.25]);
  return out;
})()
