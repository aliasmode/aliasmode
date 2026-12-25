(async () => {
  const KEYS = [2849, 2884, 2885, 2886, 2928, 2929, 2930, 2931, 2932, 2960, 2961, 2962, 2963, 2964, 2965, 2966, 2967, 2968, 2978, 3024, 3042, 3074, 3088, 3089, 3106, 3107, 3314, 3315, 3316, 3317, 3330, 3331, 3332, 3333, 3379, 3386, 3408, 3410, 3411, 3412, 3413, 3414, 3415, 7936, 7937, 7938, 10752, 32773, 32777, 32823, 32824, 32873, 32877, 32878, 32883, 32926, 32928, 32936, 32937, 32938, 32939, 32968, 32969, 32970, 32971, 33000, 33001, 33170, 33901, 33902, 34016, 34024, 34045, 34047, 34068, 34076, 34467, 34816, 34817, 34818, 34819, 34852, 34853, 34854, 34855, 34856, 34857, 34858, 34859, 34860, 34877, 34921, 34930, 34964, 34965, 35071, 35076, 35077, 35371, 35373, 35374, 35375, 35376, 35377, 35379, 35380, 35657, 35658, 35659, 35660, 35661, 35723, 35724, 35725, 35738, 35739, 35968, 35977, 35978, 35979, 36003, 36004, 36005, 36006, 36007, 36063, 36183, 36203, 36345, 36347, 36348, 36349, 36387, 36388, 36392, 36795, 37137, 37154, 37157, 37440, 37441, 37443, 37444, 37445, 37446, 37447, 38449];
  const SH = {
    webgl: {
      v: "attribute vec2 a; void main() { gl_Position = vec4(a, 0.0, 1.0); }",
      f: "precision mediump float; void main() { gl_FragColor = vec4(0.0, 1.0, 0.0, 1.0); }",
      rv: "uniform mat4 m; attribute vec4 a; varying vec2 v; void main() { gl_PointSize = 3.0; v = a.xy; gl_Position = m * a; }",
      rf: "precision highp float; uniform sampler2D s; varying vec2 v; float g(float x) { return x * x; } void main() { vec4 o = vec4(0.0); for (int i = 0; i < 4; i++) { if (i > 2 && g(v.x) > 0.5 || v.y < 0.1) continue; o += texture2D(s, v * float(i)); } if (o.a < 0.01) discard; o.x = pow(o.y, 2.0); o.z = mod(o.z, 3.0); gl_FragColor = o; }",
    },
    webgl2: {
      v: "#version 300 es\nin vec2 a; void main() { gl_Position = vec4(a, 0.0, 1.0); }",
      f: "#version 300 es\nprecision mediump float; out vec4 c; void main() { c = vec4(0.0, 1.0, 0.0, 1.0); }",
      rv: "#version 300 es\nuniform mat4 m[3]; layout(location=1) in vec4 a; flat out int k; out vec2 v; void main() { gl_PointSize = 3.0; k = gl_VertexID % 3; v = a.xy; gl_Position = m[gl_InstanceID % 3] * a; }",
      rf: "#version 300 es\nprecision highp float; uniform sampler2D s; uniform int n; in vec2 v; layout(location=0) out vec4 o; void main() { o = texelFetchOffset(s, textureSize(s, 1), 0, ivec2(1, -1)); switch (n) { case 0: o.x += 1.0; case 1: o.y = pow(o.y, 2.0); break; default: o.z = float(n % 3); } uint u = uint(n) >> 2u; o.w = float(u) + v.x; do { o.x -= 0.1; } while (o.x > 1.0 && v.y > 0.2); }",
    },
  };
  const out = { ua: navigator.userAgent };
  for (const kind of ["webgl", "webgl2"]) {
    const gl = document.createElement("canvas").getContext(kind); if (!gl) { out[kind] = null; continue; }
    const o = out[kind] = { ext: gl.getSupportedExtensions(), attr: gl.getContextAttributes() };
    for (const e of o.ext) gl.getExtension(e);
    const plain = (v) => ArrayBuffer.isView(v) ? [...v] : v && typeof v === "object" ? String(v) : v;
    const all = new Set(KEYS); for (const k in gl) if (/^[A-Z][A-Z0-9_]+$/.test(k) && typeof gl[k] === "number") all.add(gl[k]);
    o.par = {}; for (const k of [...all].sort((a, b) => a - b)) { const v = plain(gl.getParameter(k)); if (v !== null || KEYS.includes(k)) o.par[k] = v; } while (gl.getError());
    o.prec = {}; for (const s of [35632, 35633]) for (const p of [36336, 36337, 36338, 36339, 36340, 36341]) { const f = gl.getShaderPrecisionFormat(s, p); o.prec[s + "," + p] = [f.rangeMin, f.rangeMax, f.precision]; }
    if (kind === "webgl2") { o.samples = {}; for (const f of ["RGBA8", "RGB8", "RGB565", "RGBA4", "RGB5_A1", "SRGB8_ALPHA8", "R8", "RG8", "RGB10_A2", "R8UI", "RGBA8I", "RGBA32UI", "R16F", "RG16F", "RGBA16F", "R32F", "RG32F", "RGBA32F", "R11F_G11F_B10F", "DEPTH_COMPONENT16", "DEPTH_COMPONENT24", "DEPTH_COMPONENT32F", "DEPTH24_STENCIL8", "DEPTH32F_STENCIL8", "STENCIL_INDEX8"]) { const v = gl.getInternalformatParameter(gl.RENDERBUFFER, gl[f], gl.SAMPLES); o.samples[f] = v ? [...v] : v; } while (gl.getError()); }
    const dbg = gl.getExtension("WEBGL_debug_shaders"); o.text = {}; o.log = {};
    for (const [n, src] of Object.entries(SH[kind])) { const s = gl.createShader(n.endsWith("v") ? gl.VERTEX_SHADER : gl.FRAGMENT_SHADER); gl.shaderSource(s, src); gl.compileShader(s); o.text[n] = dbg.getTranslatedShaderSource(s); o.log[n] = gl.getShaderInfoLog(s); }
  }
  return out;
})()
