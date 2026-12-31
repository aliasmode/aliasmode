// facename.mjs <chrome> <letters.json> <out.json> [css family] [flags…]: which face each letter gets in every weight and slant, by the browser's own tools
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const [exe, lettersFile, outFile, family = 'system-ui', ...flags] = process.argv.slice(2);
const letters = JSON.parse(readFileSync(lettersFile, 'utf8')), dir = mkdtempSync(join(tmpdir(), 'own-fn-'));
const child = spawn(exe, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${dir}`, '--no-first-run', '--no-sandbox', '--use-mock-keychain', '--password-store=basic', '--force-device-scale-factor=1', '--test-type', '--disable-field-trial-config', ...flags, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
const url = await new Promise((ok, bad) => { let s = ''; child.stderr.on('data', d => { s += d; const m = /DevTools listening on (ws:\S+)/.exec(s); if (m) ok(m[1]); }); child.on('exit', c => bad(new Error('ended ' + c + ' ' + s.slice(-400)))); setTimeout(() => bad(new Error('no answer ' + s.slice(-400))), 60000); });
const ws = new WebSocket(url); await new Promise(f => ws.onopen = f);
let id = 0; const wait = new Map(); ws.onmessage = e => { const m = JSON.parse(e.data), w = wait.get(m.id); if (w) { wait.delete(m.id); m.error ? w[1](new Error(JSON.stringify(m.error))) : w[0](m.result); } };
const call = (method, params = {}, sessionId) => new Promise((a, b) => { wait.set(++id, [a, b]); ws.send(JSON.stringify({ id, method, params, sessionId })); });
const { targetId } = await call('Target.createTarget', { url: 'about:blank' }), { sessionId } = await call('Target.attachToTarget', { targetId, flatten: true });
const S = (m, p) => call(m, p, sessionId), run = async e => { const r = await S('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 300)); return r.result.value; };
await S('DOM.enable'); await S('CSS.enable'); await S('Runtime.enable');
const out = { letters, names: [], styles: {}, version: await run('navigator.userAgent') }, index = new Map(), no = n => { if (!index.has(n)) { index.set(n, out.names.length); out.names.push(n); } return index.get(n); };
for (const slant of ['', 'italic ']) for (const w of [100, 200, 300, 400, 500, 600, 700, 800, 900]) {
  const font = `${slant}${w} 100px ${family}`, t0 = Date.now();
  const widths = await run(`(() => { const L = ${JSON.stringify(letters)}; document.body.innerHTML = ''; const box = document.createElement('div'); box.id = 'box'; box.style.font = ${JSON.stringify(font)}; document.body.append(box); const all = L.map(c => { const d = document.createElement('div'), s = document.createElement('span'); s.textContent = String.fromCodePoint(c); d.append(s); box.append(d); return s; }); return all.map(s => Math.round(s.getBoundingClientRect().width * 100)); })()`);
  const { root } = await S('DOM.getDocument', { depth: 1 }), { nodeId } = await S('DOM.querySelector', { nodeId: root.nodeId, selector: '#box' }), { nodeIds } = await S('DOM.querySelectorAll', { nodeId, selector: 'span' });
  const faces = []; for (let i = 0; i < nodeIds.length; i += 500) faces.push(...await Promise.all(nodeIds.slice(i, i + 500).map(n => S('CSS.getPlatformFontsForNode', { nodeId: n }).then(r => no(r.fonts.map(f => f.postScriptName).join('+'))))));
  out.styles[(slant ? 'italic ' : '') + w] = { widths, faces }; console.log(font, new Set(faces).size, 'faces', Date.now() - t0, 'ms');
}
writeFileSync(outFile, JSON.stringify(out)); await call('Browser.close').catch(() => {}); setTimeout(() => process.exit(0), 500);
