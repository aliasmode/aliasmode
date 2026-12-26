// node vt.mjs <name> <browser program> [flags...]: does Apple's video hardware answer? (WebCodecs, MediaRecorder, a video, mediaCapabilities)
import { spawn, execSync } from 'node:child_process'; import { createServer } from 'node:http'; import { mkdtempSync, readFileSync, existsSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path';
const [name, exe, ...flags] = process.argv.slice(2), sleep = ms => new Promise(r => setTimeout(r, ms));
const files = { '/v.mp4': 'v.mp4', '/h.mp4': 'h.mp4' };
const srv = createServer((q, r) => { const f = files[q.url.split('?')[0]]; if (f && existsSync(f)) { const b = readFileSync(f); r.setHeader('content-type', 'video/mp4'); r.setHeader('accept-ranges', 'bytes'); const m = /bytes=(\d+)-(\d*)/.exec(q.headers.range ?? ''); if (m) { const a = +m[1], e = m[2] ? +m[2] : b.length - 1; r.statusCode = 206; r.setHeader('content-range', `bytes ${a}-${e}/${b.length}`); return r.end(b.subarray(a, e + 1)); } return r.end(b); } r.setHeader('content-type', 'text/html'); r.end('<!doctype html><body><canvas id=c width=320 height=240></canvas><video id=v muted></video>'); });
await new Promise(r => srv.listen(0, '127.0.0.1', r)); const page = `http://localhost:${srv.address().port}/`;
const port = 9700 + Math.floor(Math.random() * 90);
const child = spawn(exe, [`--user-data-dir=${mkdtempSync(join(tmpdir(), 'vt-'))}`, `--remote-debugging-port=${port}`, '--no-first-run', '--no-default-browser-check', '--use-mock-keychain', '--autoplay-policy=no-user-gesture-required', '--disable-component-update', '--disable-background-networking', ...flags, page], { stdio: 'ignore' });
const probe = `(async () => { const out = {}, T = 12000;
  const step = async (n, f) => { const t = performance.now(); let r; try { r = await Promise.race([f(), new Promise(y => setTimeout(() => y('NO ANSWER'), T))]); } catch (e) { r = e.name + ': ' + String(e.message).slice(0, 90); } out[n] = r + ' (' + Math.round(performance.now() - t) + ' ms)'; };
  const frames = n => Array.from({ length: n }, (_, i) => { const c = document.getElementById('c'), x = c.getContext('2d'); x.fillStyle = 'rgb(' + i * 9 + ',80,160)'; x.fillRect(0, 0, 320, 240); return new VideoFrame(c, { timestamp: i * 33333 }); });
  const enc = (codec, hw, keep) => async () => { let n = 0, err = ''; const e = new VideoEncoder({ output: (c, m) => { n++; keep?.push([c, m]); }, error: x => err = x.name + ': ' + x.message }); const conf = { codec, width: 320, height: 240, bitrate: 1e6, framerate: 30, hardwareAcceleration: hw }; const s = await VideoEncoder.isConfigSupported(conf); if (!s.supported) return 'not supported'; e.configure(conf); for (const f of frames(10)) { e.encode(f); f.close(); } await e.flush(); e.close(); return n + ' chunks ' + err; };
  const dec = (list, hw) => async () => { if (!list.length) return 'nothing to decode'; let n = 0, err = '', fmt = ''; const d = new VideoDecoder({ output: f => { n++; fmt = f.format; f.close(); }, error: x => err = x.name + ': ' + x.message }); d.configure({ ...list[0][1].decoderConfig, hardwareAcceleration: hw }); for (const [c] of list) d.decode(c); await d.flush(); d.close(); return n + ' pictures ' + fmt + ' ' + err; };
  const a = [], h = [];
  await step('capabilities before', async () => JSON.stringify(await navigator.mediaCapabilities.decodingInfo({ type: 'file', video: { contentType: 'video/mp4; codecs="avc1.64001f"', width: 1280, height: 720, bitrate: 1e6, framerate: 30 } })).slice(0, 80));
  await step('H.264 software encoder', enc('avc1.42001f', 'prefer-software'));
  await step('H.264 hardware encoder', enc('avc1.42001f', 'prefer-hardware', a));
  await step('H.264 hardware decoder', dec(a, 'prefer-hardware'));
  await step('H.265 hardware encoder', enc('hvc1.1.6.L93.B0', 'prefer-hardware', h));
  await step('H.265 hardware decoder', dec(h, 'prefer-hardware'));
  for (const f of ['v.mp4', 'h.mp4']) await step('video ' + f, async () => { const v = document.getElementById('v'); v.src = f; await v.play(); await new Promise(r => setTimeout(r, 1200)); const q = v.getVideoPlaybackQuality(); return v.videoWidth + 'x' + v.videoHeight + ' at ' + v.currentTime.toFixed(2) + ' s, ' + q.totalVideoFrames + ' pictures, dropped ' + q.droppedVideoFrames; });
  await step('recorder', async () => { const s = document.getElementById('c').captureStream(30), m = new MediaRecorder(s, { mimeType: 'video/mp4;codecs=avc1.42001f' }); let n = 0; m.ondataavailable = e => n += e.data.size; m.start(); const i = setInterval(() => frames(1)[0].close(), 30); await new Promise(r => setTimeout(r, 900)); clearInterval(i); await new Promise(r => { m.onstop = r; m.stop(); }); return n > 0 ? 'data' : 'no data'; });
  await step('capabilities after', async () => JSON.stringify(await navigator.mediaCapabilities.decodingInfo({ type: 'file', video: { contentType: 'video/mp4; codecs="hvc1.1.6.L93.B0"', width: 1280, height: 720, bitrate: 1e6, framerate: 30 } })).slice(0, 80));
  await step('WebGL', async () => { const g = document.createElement('canvas').getContext('webgl'); const i = g.getExtension('WEBGL_debug_renderer_info'); return g.getParameter(i.UNMASKED_RENDERER_WEBGL); });
  return out; })()`;
try {
  let t; for (let i = 0; i < 80 && !t; i++) { await sleep(500); try { t = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(x => x.type === 'page' && x.url.startsWith(page)); } catch {} }
  const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
  let look; if (process.env.SAMPLE) look = setTimeout(() => { try { const l = execSync('ps -axo pid,args').toString().split('\n').filter(x => x.includes('--type=gpu-process') && !x.includes('ps -axo')); for (const p of l) { const id = p.trim().split(/\s+/)[0]; console.log('GPU process', p.slice(0, 200)); console.log(execSync(`sample ${id} 2 -mayDie 2>&1 | head -230`).toString()); } } catch (e) { console.log('no sample', String(e).slice(0, 200)); } }, +process.env.SAMPLE);
  const waiting = new Map(); let id = 0; ws.onmessage = e => { const m = JSON.parse(e.data); waiting.get(m.id)?.(m); };
  const run = (expression, ms) => Promise.race([new Promise(y => { waiting.set(++id, y); ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true, userGesture: true } })); }), sleep(ms).then(() => 'the page itself gave no answer')]);
  for (let i = 0; i < 40; i++) { const s = await run('document.readyState + !!document.getElementById("c")', 3000); if (s.result?.result?.value === 'completetrue') break; await sleep(250); } await sleep(1200);
  let r; for (let i = 0; i < 3; i++) { r = await run(probe, 170000); if (!r.error) break; console.log('again:', r.error.message); await sleep(1000); }
  clearTimeout(look); console.log('==', name); console.log(JSON.stringify(r.result?.result?.value ?? r, null, 1));
} catch (e) { console.log('==', name, 'FAILED', String(e)); }
child.kill('SIGKILL'); srv.close(); await sleep(500); process.exit(0);
