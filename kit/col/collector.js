// raw pixels of a few emoji at usual sizes
const EMO = ["1F603", "1F600", "2764-FE0F", "1F1FA-1F1F8", "1F525", "1F468-200D-1F469-200D-1F467", "1F44D-1F3FD", "1F970"];
const SIZES = [10, 11, 12, 13, 13.333, 14, 14.667, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 30, 32, 33, 36, 40, 41, 44, 48, 49, 50, 52, 53, 56, 60, 64, 65, 72, 80, 96, 97, 100, 120, 128, 144, 160, 161, 200, 256];
const SpoofLensCollector = { async collect() {
  const b64 = (u) => { let s = ""; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode.apply(null, u.subarray(i, i + 32768)); return btoa(s); };
  const out = []; const w = document.createElement("canvas").getContext("2d"); w.font = '20px "Apple Color Emoji"'; w.measureText("\u{1F600}"); await new Promise((r) => setTimeout(r, 500));
  for (const white of [false, true]) for (const e of white ? EMO.slice(0, 3) : EMO) for (const s of SIZES) {
    const t = String.fromCodePoint(...e.split("-").map((a) => parseInt(a, 16))); const side = Math.ceil(s * 1.25) + 12;
    const c = document.createElement("canvas"); c.width = side; c.height = side; const x = c.getContext("2d", { willReadFrequently: true });
    if (white) { x.fillStyle = "#fff"; x.fillRect(0, 0, side, side); x.fillStyle = "#000"; }
    x.font = s + 'px "Apple Color Emoji"'; const y = Math.round(s) + 6; x.fillText(t, 4, y);
    out.push([e, s, white ? 1 : 0, side, y, x.measureText(t).width, b64(new Uint8Array(x.getImageData(0, 0, side, side).data.buffer))]);
  }
  return { ua: navigator.userAgent, dpr: devicePixelRatio, out };
} };
