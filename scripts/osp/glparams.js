// the list of WebGL parameters as the open FingerprintJS builds it, and its MurmurHash3 x64 128
(async () => {
  const valid = new Set([10752,2849,2884,2885,2886,2928,2929,2930,2931,2932,2960,2961,2962,2963,2964,2965,2966,2967,2968,2978,3024,3042,3088,3089,3106,3107,32773,32777,32823,32824,32936,32937,32938,32939,32968,32969,32970,32971,3317,33170,3333,3379,3386,33901,33902,34016,34024,34076,3408,3410,3411,3412,3413,3414,3415,34467,34816,34817,34818,34819,34877,34921,34930,35660,35661,35724,35738,35739,36003,36004,36005,36347,36348,36349,37440,37441,37443,7936,7937,7938]);
  const gl = document.createElement("canvas").getContext("webgl"); if (!gl) return { none: 1 };
  const names = Object.keys(gl.__proto__).filter((k) => typeof k === "string" && !k.match(/[^A-Z0-9_x]/));
  const list = names.map((n) => { const c = gl[n]; let v = ""; if (valid.has(c)) { const p = gl.getParameter(c); v = "=" + p; } return `${n}=${c}${v}`; });
  return { n: list.length, values: list.filter((x) => x.split("=").length > 2), attrs: Object.entries(gl.getContextAttributes()).map(([k, v]) => k + "=" + v), list };
})()
