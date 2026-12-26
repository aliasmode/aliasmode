// Everything that the WebGPU adapter and a device made with all of it say
(async () => {
  const adapter = await navigator.gpu?.requestAdapter();
  if (!adapter) return { format: navigator.gpu?.getPreferredCanvasFormat(), adapter: null };
  const row = (from) => { const out = {}; for (const name in from) if (typeof from[name] !== 'function' && typeof from[name] !== 'object') out[name] = from[name]; return out; };
  const limits = row(adapter.limits), features = [...adapter.features].sort();
  const device = await adapter.requestDevice({ requiredFeatures: features, requiredLimits: limits }).catch((error) => String(error));
  return { format: navigator.gpu.getPreferredCanvasFormat(), info: row(adapter.info), features, limits, wgsl: [...navigator.gpu.wgslLanguageFeatures].sort(),
    device: device.limits ? { limits: row(device.limits), features: [...device.features].sort() } : device };
})()
