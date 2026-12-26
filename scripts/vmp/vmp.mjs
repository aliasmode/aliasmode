// node vmp.mjs <name> <browser program> [flags...]: what Widevine's licence servers say about this browser
import { spawn } from 'node:child_process'; import { mkdtempSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path';
const [name, exe, ...flags] = process.argv.slice(2), port = 9700 + Math.floor(Math.random() * 90), sleep = ms => new Promise(r => setTimeout(r, ms));
const page = 'https://castlabs.github.io/wv-vmp-lab/';
const child = spawn(exe, [`--user-data-dir=${mkdtempSync(join(tmpdir(), 'vmp-'))}`, `--remote-debugging-port=${port}`, '--no-first-run', '--no-default-browser-check', '--autoplay-policy=no-user-gesture-required', ...flags, page], { stdio: 'ignore' });
const list = async () => { try { return await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); } catch { return []; } };
const open = async match => { for (let i = 0; i < 60; i++) { const t = (await list()).find(x => x.type === 'page' && x.url.startsWith(match)); if (t) return t; await sleep(500); } throw new Error('no page ' + match); };
const attach = async t => { const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r); let id = 0; const w = new Map(); ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id) w.get(m.id)(m); };
  const send = (method, params = {}) => new Promise(r => { w.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
  return async e => (await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true, userGesture: true })).result?.result?.value; };
const out = { name };
try {
  const lab = await attach(await open(page));
  await fetch(`http://127.0.0.1:${port}/json/new?chrome://components`, { method: 'PUT' }).catch(() => {});
  const parts = await attach(await open('chrome://components'));
  await sleep(4000);
  const has = `navigator.requestMediaKeySystemAccess('com.widevine.alpha', [{initDataTypes: ['cenc'], videoCapabilities: [{contentType: 'video/mp4; codecs="avc1.42E01E"', robustness: 'SW_SECURE_CRYPTO'}]}]).then(a => a.createMediaKeys()).then(() => true, () => false)`;
  const t0 = Date.now();
  while (!(out.widevine = await lab(has)) && Date.now() - t0 < 240000) {
    out.components = await parts(`(() => { const all = [...document.querySelectorAll('.component, [id*=component]')].map(e => e.innerText).filter(x => /Widevine/i.test(x)); document.querySelectorAll('button').forEach(b => { if (/widevine|oimompecagnajdejgnnjijobebaeigek/i.test(b.id + (b.closest('.component')?.innerText ?? ''))) b.click(); }); return all.slice(-1)[0]?.replace(/\\s+/g, ' ').slice(0, 200); })()`);
    await sleep(8000);
  }
  out.after = Math.round((Date.now() - t0) / 1000);
  for (const x of await list()) if (x.type === 'page' && !x.url.startsWith(page)) await fetch(`http://127.0.0.1:${port}/json/close/${x.id}`);
  await fetch(`http://127.0.0.1:${port}/json/activate/${(await open(page)).id}`); await sleep(1500); out.visible = await lab('document.visibilityState');
  out.log = [];
  for (const backend of ['https://proxy.widevine.com/proxy', 'https://proxy.uat.widevine.com/proxy']) {
    await lab(`document.getElementById('backendSelect').value = ${JSON.stringify(backend)}; document.getElementById('loadContentBtn').click(); 1`);
    for (let i = 0; i < 25; i++) { await sleep(1000); const t = await lab(`document.getElementById('logBox').textContent`); if (/<< LICENSE|<< ERROR|Error/.test(t)) break; }
    await sleep(1500); out.log.push(await lab(`document.getElementById('logBox').textContent`));
  }
  // sizes of the messages a page gets (the certificate comes from Google's public test proxy), then real playback on public test servers
  const flow = `(async () => { const a = await navigator.requestMediaKeySystemAccess('com.widevine.alpha', [{initDataTypes: ['cenc'], videoCapabilities: [{contentType: 'video/mp4; codecs="avc1.42E01E"', robustness: 'SW_SECURE_CRYPTO'}]}]); const k = await a.createMediaKeys(), sizes = [], pssh = Uint8Array.from(atob('AAAAW3Bzc2gAAAAA7e+LqXnWSs6jyCfc1R0h7QAAADsIARIQ62dqu8s0Xpa7z2FmMPGj2hoNd2lkZXZpbmVfdGVzdCIQZmtqM2xqYVNkZmFsa3IzaioCSEQyAA=='), c => c.charCodeAt(0));
    const next = s => new Promise((r, no) => { s.onmessage = e => r(new Uint8Array(e.message)); setTimeout(() => no('no message'), 15000); });
    const readable = m => (new TextDecoder('latin1').decode(m).match(/[A-Za-z_]{4,}/g) ?? []).slice(0, 12).join(' ');
    let s = k.createSession(), m = next(s); await s.generateRequest('cenc', pssh); m = await m; sizes.push(m.byteLength); let cert = null;
    if (m.byteLength < 10) { cert = new Uint8Array(await (await fetch('https://proxy.widevine.com/proxy', { method: 'POST', body: m })).arrayBuffer()); m = next(s); await s.update(cert); m = await m; sizes.push(m.byteLength, readable(m)); }
    else { cert = new Uint8Array(await (await fetch('https://proxy.widevine.com/proxy', { method: 'POST', body: new Uint8Array([8, 4]) })).arrayBuffer()); }
    const k2 = await a.createMediaKeys(); let set = await k2.setServerCertificate(cert).catch(e => String(e)); s = k2.createSession(); m = next(s); await s.generateRequest('cenc', pssh); m = await m; sizes.push('certificate set first: ' + set, m.byteLength, readable(m)); return sizes; })().catch(e => String(e))`;
  out.sizes = [await lab(flow), await lab(flow)];
  await fetch(`http://127.0.0.1:${port}/json/new?https://shaka-player-demo.appspot.com/demo/`, { method: 'PUT' }).catch(() => {});
  const demo = await attach(await open('https://shaka-player-demo.appspot.com/demo')); await sleep(4000);
  out.play = {};
  for (const [what, mpd, server] of [['google', 'https://storage.googleapis.com/shaka-demo-assets/angel-one-widevine/dash.mpd', 'https://cwip-shaka-proxy.appspot.com/no_auth'], ['sintel', 'https://storage.googleapis.com/shaka-demo-assets/sintel-widevine/dash.mpd', 'https://cwip-shaka-proxy.appspot.com/no_auth'], ['hdcp-none', 'https://storage.googleapis.com/wvmedia/cenc/h264/tears/tears.mpd', 'https://proxy.uat.widevine.com/proxy?provider=widevine_test'], ['production', 'https://storage.googleapis.com/wvmedia/cenc/h264/tears/tears.mpd', 'https://proxy.widevine.com/proxy?provider=widevine_test']])
    out.play[what] = await demo(`(async () => { const v = document.createElement('video'); v.muted = true; document.body.append(v); const p = new shaka.Player(); await p.attach(v); let err = ''; p.addEventListener('error', e => err = 'error ' + e.detail.code); p.configure({ drm: { servers: { 'com.widevine.alpha': ${JSON.stringify(server)} } } }); try { await p.load(${JSON.stringify(mpd)}); } catch (e) { return 'load failed ' + (e.code ?? e) + ' ' + JSON.stringify(e.data ?? '').slice(0, 160); } v.play(); for (let i = 0; i < 20 && v.currentTime < 3; i++) await new Promise(r => setTimeout(r, 500)); const t = v.currentTime; await p.destroy(); v.remove(); return (err || 'plays') + ' ' + t.toFixed(1); })().catch(e => String(e))`);
} catch (e) { out.error = String(e); }
console.log(JSON.stringify(out, null, 1)); child.kill('SIGKILL'); await sleep(500); process.exit(0);
