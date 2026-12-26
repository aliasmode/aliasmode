// node h264p.mjs <chrome> [flags]: what an offer shows for each codec that only the sender lists
import { spawn } from 'node:child_process'; import { mkdtempSync, rmSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path';
const [exe, ...flags] = process.argv.slice(2); const dir = mkdtempSync(join(tmpdir(), 'wptrun-'));
const c = spawn(exe, [`--user-data-dir=${dir}`, '--headless=new', '--remote-debugging-port=0', '--no-first-run', ...(process.platform === 'linux' ? ['--no-sandbox', '--password-store=basic'] : ['--use-mock-keychain']), ...flags, 'http://127.0.0.1:8000/common/blank.html'], { stdio: ['ignore', 'ignore', 'pipe'] });
const ws = await new Promise((y, n) => { let t = ''; c.stderr.on('data', d => { t += d; const m = /listening on (ws:\S+)/.exec(t); if (m) y(m[1]); }); setTimeout(() => n(new Error(t.slice(-300))), 30000); });
const port = new URL(ws).port; let tab; for (let i = 0; i < 50 && !tab; i++) { tab = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(x => x.type === 'page'); await new Promise(r => setTimeout(r, 200)); }
const s = new WebSocket(tab.webSocketDebuggerUrl); await new Promise(r => s.onopen = r); let id = 0; const w = new Map(); s.onmessage = e => { const m = JSON.parse(e.data); if (m.id) w.get(m.id)?.(m.result ?? m.error); };
const send = (method, params = {}) => new Promise(r => { w.set(++id, r); s.send(JSON.stringify({ id, method, params })); });
const code = `(async () => {
  const cap = (k, m) => k.getCapabilities('video').codecs.filter(c => c.mimeType === m).map(c => c.sdpFmtpLine ?? '');
  const out = {};
  for (const m of ['video/H264', 'video/H265']) {
    const S = cap(RTCRtpSender, m), R = cap(RTCRtpReceiver, m); const o = out[m] = { send: S, recv: R, offers: {} };
    for (const dir of ['sendonly', 'recvonly', 'sendrecv']) {
      const pc = new RTCPeerConnection(); pc.addTransceiver('video', { direction: dir }); const sdp = (await pc.createOffer()).sdp;
      const pts = [...sdp.matchAll(/a=rtpmap:(\\d+) (H26[45])\\//g)].filter(x => 'video/' + x[2] === m).map(x => x[1]);
      o.offers[dir] = pts.map(p => (new RegExp('a=fmtp:' + p + ' (.*)\\\\r').exec(sdp) ?? [])[1]); pc.close();
    }
    for (const f of S.filter(x => !R.includes(x))) {
      const pc = new RTCPeerConnection(); const t = pc.addTransceiver('video', { direction: 'sendonly' });
      try { t.setCodecPreferences([RTCRtpSender.getCapabilities('video').codecs.find(c => c.mimeType === m && c.sdpFmtpLine === f)]); const sdp = (await pc.createOffer()).sdp;
        (o.only ??= {})[f] = [...sdp.matchAll(/a=(?:rtpmap|fmtp):\\d+ .*/g)].map(x => x[0]); } catch (e) { (o.only ??= {})[f] = String(e); } pc.close();
    }
  }
  return JSON.stringify(out);
})()`;
const r = await send('Runtime.evaluate', { expression: code, awaitPromise: true, returnByValue: true }); console.log(r.result?.value ?? JSON.stringify(r)); c.kill('SIGKILL'); setTimeout(() => { try { rmSync(dir, { recursive: true, force: true }); } catch {} process.exit(0); }, 500);
