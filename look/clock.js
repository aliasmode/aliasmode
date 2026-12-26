const adapter = await navigator.gpu.requestAdapter();
const out = {adapter: adapter && [adapter.info.vendor, adapter.info.architecture, adapter.info.device, adapter.info.description], errors: []};
if (adapter?.features.has("timestamp-query")) {
  const device = await adapter.requestDevice({requiredFeatures: ["timestamp-query"]});
  device.onuncapturederror = (event) => out.errors.push(event.error.message);
  const count = 152, offset = 256, size = count * 8;
  const querySet = device.createQuerySet({type: "timestamp", count});
  const results = device.createBuffer({size: offset + size, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC});
  const data = device.createBuffer({size: 65536, usage: GPUBufferUsage.STORAGE});
  const module = device.createShaderModule({code: "@group(0) @binding(0) var<storage, read_write> d: array<u32>; @compute @workgroup_size(64) fn main(@builtin(global_invocation_id) i: vec3u) { for (var k = 0u; k < 200u; k++) { d[i.x] = d[i.x] * 3u + k; } }"});
  const pipeline = device.createComputePipeline({layout: "auto", compute: {module, entryPoint: "main"}});
  const group = device.createBindGroup({layout: pipeline.getBindGroupLayout(0), entries: [{binding: 0, resource: {buffer: data}}]});
  const stamps = async (work) => {
    const read = device.createBuffer({size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ});
    const encoder = device.createCommandEncoder();
    for (let i = 0; i < count - 2; i += 2) {
      const pass = encoder.beginComputePass({timestampWrites: {querySet, beginningOfPassWriteIndex: i, endOfPassWriteIndex: i + 1}});
      if (work) { pass.setPipeline(pipeline); pass.setBindGroup(0, group); pass.dispatchWorkgroups(16); }
      pass.end();
    }
    encoder.resolveQuerySet(querySet, 0, count, results, offset);
    encoder.copyBufferToBuffer(results, offset, read, 0, size);
    device.queue.submit([encoder.finish()]);
    await read.mapAsync(GPUMapMode.READ);
    return {at: Date.now(), values: Array.from(new BigUint64Array(read.getMappedRange()), String)};
  };
  await stamps(true);
  out.work = await stamps(true); out.empty = await stamps(false);
  await new Promise((done) => setTimeout(done, 700)).catch(() => {});
  out.later = await stamps(true);
}
if (adapter && !adapter.features.has("timestamp-query")) {
  // Every device gets the program that converts timestamps, so a device proves that this driver compiles it.
  const device = await adapter.requestDevice().catch((e) => (out.errors.push(String(e)), null));
  if (device) {
    device.pushErrorScope("validation"); device.pushErrorScope("internal");
    device.createBuffer({size: 256, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC});
    out.errors.push(...[await device.popErrorScope(), await device.popErrorScope()].filter(Boolean).map((e) => e.message));
    out.device = true;
  }
}
console.log("RESULT " + JSON.stringify(out));
