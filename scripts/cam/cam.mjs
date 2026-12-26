// node cam.mjs <name> <browser program> [flags...]: which cameras a page sees, and what each one sends
import { spawn } from 'node:child_process'; import { createServer } from 'node:http'; import { mkdtempSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path';
const [name, exe, ...flags] = process.argv.slice(2), port = 9700 + Math.floor(Math.random() * 90), sleep = ms => new Promise(r => setTimeout(r, ms));
const srv = createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end('<body><video id=v autoplay muted></video>'); }); await new Promise(r => srv.listen(0, '127.0.0.1', r));
const page = `http://localhost:${srv.address().port}/`;
const child = spawn(exe, [`--user-data-dir=${mkdtempSync(join(tmpdir(), 'cam-'))}`, `--remote-debugging-port=${port}`, '--no-first-run', '--no-default-browser-check', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required', ...flags, page], { stdio: 'ignore' });
const probe = `(async () => { const o = {}, wait = ms => new Promise(r => setTimeout(r, ms));
  const list = async () => (await navigator.mediaDevices.enumerateDevices()).map(d => [d.kind, d.label, d.deviceId.slice(0, 6), d.groupId.slice(0, 6)].join('|'));
  const limit = p => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('timeout')), 25000))]);
  const look = async video => { const r = {}; try { const s = await limit(navigator.mediaDevices.getUserMedia({ video })), k = s.getVideoTracks()[0], v = document.getElementById('v');
      r.label = k.label; const set = k.getSettings(), caps = k.getCapabilities(); r.settings = [set.width, set.height, set.frameRate, set.facingMode, set.resizeMode].join(' '); r.caps = JSON.stringify({ w: caps.width, h: caps.height, f: caps.frameRate, m: caps.facingMode });
      const ready = new Promise(y => v.onloadeddata = y); v.srcObject = s; await limit(ready); const c = document.createElement('canvas'); c.width = 32; c.height = 18; const x = c.getContext('2d', { willReadFrequently: true }); r.pictures = [];
      for (let i = 0; i < 5; i++) { await wait(700); x.drawImage(v, 0, 0, 32, 18); const d = x.getImageData(0, 0, 32, 18).data, a = [0, 0, 0]; for (let j = 0; j < d.length; j += 4) for (let n = 0; n < 3; n++) a[n] += d[j + n]; r.pictures.push(a.map(z => Math.round(z / 576)).join()); }
      r.size = v.videoWidth + 'x' + v.videoHeight; try { const p = new ImageCapture(k), b = await limit(p.takePhoto()); r.photo = b.type + ' ' + b.size; } catch (e) { r.photo = e.name + ': ' + e.message; } s.getTracks().forEach(t => t.stop()); } catch (e) { r.error = e.name + ': ' + e.message; } return r; };
  o.before = await list(); o.first = await look(true); o.after = await list(); o.each = [];
  for (const d of await navigator.mediaDevices.enumerateDevices()) if (d.kind === 'videoinput') { await wait(500); o.each.push(await look({ deviceId: { exact: d.deviceId }, width: 1280, height: 720 })); }
  try { const s = await limit(navigator.mediaDevices.getUserMedia({ audio: true })); o.microphone = s.getAudioTracks()[0].label; s.getTracks().forEach(t => t.stop()); } catch (e) { o.microphone = e.name + ': ' + e.message; }
  return o; })()`;
try {
  let t; for (let i = 0; i < 80 && !t; i++) { await sleep(500); try { t = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(x => x.type === 'page' && x.url.startsWith(page)); } catch {} }
  await sleep(2500); const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
  const r = await new Promise(y => { ws.onmessage = e => y(JSON.parse(e.data)); ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: probe, awaitPromise: true, returnByValue: true, userGesture: true } })); });
  console.log('==', name); console.log(JSON.stringify(r.result?.result?.value ?? r, null, 1));
} catch (e) { console.log('==', name, 'FAILED', String(e)); }
child.kill('SIGKILL'); srv.close(); await sleep(500); process.exit(0);
