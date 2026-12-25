(async () => {
  const face = new FontFace('One Weight', 'local("DejaVu Serif"), local("Arial"), local("Helvetica")');
  document.fonts.add(await face.load());
  const out = {};
  for (const w of ['normal', 'bold']) {
    const f = document.createElement('input');
    f.style.cssText = `padding:0;border:0;font:${w} 20px "One Weight"`;
    const d = document.createElement('div');
    d.style.cssText = `width:10ch;font:${w} 20px "One Weight"`;
    document.body.append(f, d);
    out[w] = [f.getBoundingClientRect().width, d.getBoundingClientRect().width];
    f.remove(); d.remove();
  }
  for (const u of ['chrome://global/content/aboutSupport.js', 'chrome://global/content/crashes.js', 'chrome://browser/content/browser-init.js', 'chrome://global/content/aboutAbout.js', 'chrome://global/content/elements/button.js', 'chrome://global/content/customElements.js', 'chrome://global/content/aboutLogging.js', 'chrome://global/content/aboutUrlClassifier.js'])
    out[u] = await new Promise((r) => { const s = document.createElement('script'); s.onload = () => r(true); s.onerror = () => r(false); s.src = u; document.head.append(s); setTimeout(() => r(null), 4000); });
  return out;
})()
