(async () => {
  const W = 260, H = 60;
  const parts = {
    timesEmoji: (x) => { x.fillStyle = '#069'; x.font = '15px "Times New Roman", serif'; x.fillText('Cwm fjordbank gly \u{1F603}', 2, 15); },
    times: (x) => { x.fillStyle = '#069'; x.font = '15px "Times New Roman", serif'; x.fillText('Cwm fjordbank gly', 2, 15); },
    emoji: (x) => { x.fillStyle = '#069'; x.font = '15px "Times New Roman", serif'; x.fillText('\u{1F603}', 2, 15); },
    arial: (x) => { x.fillStyle = '#069'; x.font = '12px Arial, sans-serif'; x.fillText('Quick zephyrs blow', 4, 52); },
    big: (x) => { x.fillStyle = '#069'; x.font = '40px Arial, sans-serif'; x.fillText('Quick zeph', 4, 50); },
    serif: (x) => { x.fillStyle = '#069'; x.font = '15px serif'; x.fillText('Quick zephyrs blow', 4, 50); },
    mono: (x) => { x.fillStyle = '#069'; x.font = '15px monospace'; x.fillText('Quick zephyrs blow', 4, 50); },
    systemui: (x) => { x.fillStyle = '#069'; x.font = '15px system-ui'; x.fillText('Quick zephyrs blow', 4, 50); },
    arabic: (x) => { x.fillStyle = '#069'; x.font = '15px Arial'; x.fillText('\u0645\u0631\u062D\u0628\u0627', 4, 50); },
    chinese: (x) => { x.fillStyle = '#069'; x.font = '15px Arial'; x.fillText('\u4F60\u597D\u4E16\u754C', 4, 50); },
    arc: (x) => { x.beginPath(); x.arc(100, 30, 20, 0, Math.PI * 2); x.fillStyle = 'rgba(255,0,255,0.6)'; x.fill(); },
    gradient: (x) => { const g = x.createLinearGradient(0, 0, 200, 40); g.addColorStop(0, 'red'); g.addColorStop(1, 'blue'); x.fillStyle = g; x.fillRect(0, 0, 200, 50); },
  };
  const src = `const P={${Object.entries(parts).map(([k, f]) => `${k}:${f}`).join(',')}};onmessage=()=>{const o={};for(const k in P){const c=new OffscreenCanvas(${W},${H});const x=c.getContext('2d');P[k](x);o[k]={d:x.getImageData(0,0,${W},${H}).data,w:x.measureText('Quick zephyrs blow').width}}postMessage(o)}`;
  const w = new Worker(URL.createObjectURL(new Blob([src]))); const got = new Promise((r) => { w.onmessage = (e) => r(e.data); w.onerror = (e) => r({ err: e.message }); }); w.postMessage(1); const k2 = await got; if (k2.err) return k2;
  const out = {};
  for (const k in parts) {
    const row = {}; const cs = { page: () => { const c = document.createElement('canvas'); c.width = W; c.height = H; return c; }, offPage: () => new OffscreenCanvas(W, H) };
    const px = {}; for (const n in cs) { const x = cs[n]().getContext('2d'); parts[k](x); px[n] = x.getImageData(0, 0, W, H).data; }
    const cw = document.createElement('canvas'); cw.width = W; cw.height = H; const xw = cw.getContext('2d', { willReadFrequently: true }); parts[k](xw); px.readOften = xw.getImageData(0, 0, W, H).data;
    px.worker = k2[k].d;
    for (const n of ['offPage', 'readOften', 'worker']) { let c = 0, m = 0; for (let i = 0; i < px.page.length; i++) { const d = Math.abs(px.page[i] - px[n][i]); if (d) { c++; m = Math.max(m, d); } } row[n] = c ? `${c} max ${m}` : 'same'; }
    let ink = 0; for (let i = 3; i < px.page.length; i += 4) if (px.page[i]) ink++; row.ink = ink; out[k] = row;
  }
  return out;
})()
