(() => {
  const canvas = (draw, options) => {
    const c = Object.assign(document.createElement("canvas"), {width: 48, height: 32}).getContext("2d", {willReadFrequently: true, ...options});
    const noise = c.createImageData(48, 32);
    for (let i = 0, s = 99; i < noise.data.length; i++) noise.data[i] = (s = s * 48271 % 2147483647) & 255;
    c.putImageData(noise, 0, 0);
    draw(c);
    return c;
  };
  const other = canvas((c) => c.clearRect(20, 4, 9, 9)).canvas;
  const gradient = (c) => {
    const g = c.createLinearGradient(3, 2, 44, 29);
    g.addColorStop(0, "rgba(255, 40, 0, 0.3)");
    g.addColorStop(1, "rgba(20, 0, 255, 0.8)");
    return g;
  };
  const mode = (name, style) => (c) => { c.globalCompositeOperation = name; c.fillStyle = style ? style(c) : "rgba(190, 60, 30, 0.55)"; c.fillRect(5, 4, 38, 23); };
  const pictures = {
    fill: mode("source-over"),
    image: (c) => c.drawImage(other, 5, 3),
    turned: (c) => { c.translate(24, 16); c.rotate(0.4); c.drawImage(other, -20, -15); },
    scaled: (c) => c.drawImage(other, 3, 4, 41, 23),
    multiply: mode("multiply"),
    atop: mode("source-atop", gradient),
    burn: mode("color-burn"),
    hue: mode("hue"),
    blur: (c) => { c.filter = "blur(2.5px)"; c.drawImage(other, 5, 3); },
    clip: (c) => { c.arc(24, 16, 13, 0, 7); c.clip(); c.drawImage(other, 5, 3); },
    p3: (c) => { c.arc(24, 16, 13, 0, 7); c.fill(); },
  };
  return Object.fromEntries(Object.entries(pictures).map(([name, draw]) => {
    let sum = -1;
    for (const byte of canvas(draw, name === "p3" ? {colorSpace: "display-p3"} : {}).getImageData(0, 0, 48, 32).data)
      for (let k = 0, x = sum ^= byte; k < 8; k++, x = sum) sum = x & 1 ? x >>> 1 ^ 0xedb88320 : x >>> 1;
    return [name, (~sum >>> 0).toString(16).padStart(8, "0")];
  }));
}
)()
