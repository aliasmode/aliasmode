(async () => {
  // Random scaling of pictures: createImageBitmap with resize options, drawImage downscaling, an <img> of SVG and of PNG
  let s = 4242; const r = () => (s = s * 48271 % 2147483647) / 2147483647, int = (n) => Math.floor(r() * n);
  const src = document.createElement("canvas"); src.width = 97; src.height = 71; const g = src.getContext("2d"); const d = g.createImageData(97, 71); for (let i = 0; i < d.data.length; i++) d.data[i] = i % 4 === 3 ? 255 : int(256); g.putImageData(d, 0, 0);
  const img = new Image(); img.src = src.toDataURL(); await img.decode();
  const out = [], kinds = [], c = document.createElement("canvas"); c.width = 220; c.height = 170; const x = c.getContext("2d", { willReadFrequently: true });
  const sum = (a) => { let h = 7; for (let i = 0; i < a.length; i++) h = (Math.imul(h, 31) + a[i]) | 0; return h; };
  for (let n = 0; n < 600; n++) { const w = 3 + int(200), h = 3 + int(150), q = ["pixelated", "low", "medium", "high"][int(4)], k = n % 3; x.clearRect(0, 0, 220, 170);
    if (k === 0) { const b = await createImageBitmap(src, { resizeWidth: w, resizeHeight: h, resizeQuality: q }); x.drawImage(b, 0, 0); }
    else { x.imageSmoothingEnabled = true; if (q !== "pixelated") x.imageSmoothingQuality = q; x.drawImage(k === 1 ? src : img, 0, 0, w, h); }
    out.push(sum(x.getImageData(0, 0, w, h).data)); kinds.push(["bitmap", "canvas", "image"][k] + " " + q + " " + w + "x" + h); }
  return { out, kinds };
})()
