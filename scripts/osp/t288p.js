(async () => {
  const canvas = (draw, options) => {
    const c = Object.assign(document.createElement("canvas"), {width: 48, height: 32}).getContext("2d", {willReadFrequently: true, ...options});
    const noise = c.createImageData(48, 32);
    for (let i = 0, s = 99; i < noise.data.length; i++) noise.data[i] = (s = s * 48271 % 2147483647) & 255;
    c.putImageData(noise, 0, 0); draw(c); return c;
  };
  const other = canvas((c) => c.clearRect(20, 4, 9, 9)).canvas;
  const jxl = "/woHBwAViAYArAHZVBgAgAqVUcYNXs71fPmhw2LaxnWGttq2sIQx8YyDhQC0BgBYMVKbS8JUAaz/D0IM9nMnQPH/gSep/2E3fwBFHwH+evGlDcPnhG/CugC4GAFrkzCARaMAEP5Xig4MxnLXAGcdlSSGJC8uAA==";
  const file = await createImageBitmap(new Blob([Uint8Array.from(atob(jxl), (c) => c.charCodeAt(0))]), {colorSpaceConversion: "none"});
  const mode = (name) => (c) => { c.globalCompositeOperation = name; c.fillStyle = "rgba(190, 60, 30, 0.55)"; c.fillRect(5, 4, 38, 23); };
  const pictures = {
    image: (c) => c.drawImage(other, 5, 3),
    turned: (c) => { c.translate(24, 16); c.rotate(0.4); c.drawImage(other, -20, -15); },
    multiply: mode("multiply"),
    burn: mode("color-burn"),
    blur: (c) => { c.filter = "blur(2.5px)"; c.drawImage(other, 5, 3); },
    p3: (c) => { c.arc(24, 16, 13, 0, 7); c.fill(); },
    jxl: (c) => c.drawImage(file, 0, 0),
    gradient: (c) => {
      let s = 7; const colour = () => `oklch(${(s = s * 48271 % 2147483647) % 100}% ${s % 97 / 400} ${s % 359})`;
      for (let y = 0; y < 32; y++) {
        c.fillStyle = c.createLinearGradient(0, 0, 48, 0); c.fillStyle.addColorStop(0, colour()); c.fillStyle.addColorStop(1, colour());
        c.fillRect(0, y, 48, 1);
      }
    },
  };
  const architecture = (await navigator.userAgentData?.getHighEntropyValues(["architecture"]))?.architecture;
  return [architecture, Object.fromEntries(Object.entries(pictures).map(([name, draw]) => {
    let sum = -1;
    const options = {p3: {colorSpace: "display-p3"}, gradient: {colorType: "float16"}}[name];
    const {data} = canvas(draw, options).getImageData(0, 0, 48, 32, name === "gradient" ? {pixelFormat: "rgba-float16"} : {});
    for (const byte of new Uint8Array(data.buffer))
      for (let k = 0, x = sum ^= byte; k < 8; k++, x = sum) sum = x & 1 ? x >>> 1 ^ 0xedb88320 : x >>> 1;
    return [name, (~sum >>> 0).toString(16).padStart(8, "0")];
  }))];
})()
