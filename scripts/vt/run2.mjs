// Runs pages of the public web-platform tests in one browser and writes every answer.
// usage: node run.mjs <browser program> <list.json> <out.json> [browser flags...]
// env: WORKERS (browsers at once, 4), HEADED=1, FROM/TO (part of the list), LIMIT (seconds for the whole run)
import { spawn, execSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [exe, listFile, outFile, ...flags] = process.argv.slice(2);
const WORKERS = +(process.env.WORKERS ?? 4);
const SHORT = +(process.env.SHORT ?? 11) * 1000, LONG = +(process.env.LONG ?? 16) * 1000;
let list = JSON.parse(readFileSync(listFile, 'utf8'));
list = list.slice(+(process.env.FROM ?? 0), +(process.env.TO ?? list.length));
const HTTP = 'http://web-platform.test:8000', HTTPS = 'https://web-platform.test:8443', H2 = 'https://web-platform.test:9000';
const until = Date.now() + +(process.env.LIMIT ?? 100000) * 1000;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const results = {};
let looks = +(process.env.LOOKS ?? 0);

function address(url) {
  const name = url.split('?')[0].split('#')[0];
  const flags = name.split('/').pop().split('.').slice(1);
  if (flags.includes('h2')) return H2 + url;
  if (flags.includes('https') || flags.includes('serviceworker')) return HTTPS + url;
  return HTTP + url;
}

class Browser {
  async start() {
    this.dir = mkdtempSync(join(tmpdir(), 'wptrun-'));
    const args = [`--user-data-dir=${this.dir}`, '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check',
      ...(process.env.HEADED ? [] : ['--headless=new']), '--autoplay-policy=no-user-gesture-required', '--disable-popup-blocking',
      '--ignore-certificate-errors', '--host-resolver-rules=MAP nonexistent.*.test ^NOTFOUND, MAP *.test 127.0.0.1, MAP *.test. 127.0.0.1',
      '--disable-field-trial-config', '--disable-background-networking', '--disable-component-update',
      ...(process.platform === 'linux' ? ['--no-sandbox', '--password-store=basic'] : []),
      ...(process.platform === 'darwin' ? ['--use-mock-keychain'] : []), ...flags, 'about:blank'];
    this.child = spawn(exe, args, { stdio: 'ignore' });
    this.dead = false;
    this.child.on('exit', () => { this.dead = true; for (const w of this.waiting?.values() ?? []) w.no(new Error('browser ended')); });
    const file = join(this.dir, 'DevToolsActivePort');
    for (let i = 0; i < 300 && !existsSync(file); i++) await sleep(100);
    await sleep(100);
    const [port, path] = readFileSync(file, 'utf8').trim().split('\n');
    this.ws = new WebSocket(`ws://127.0.0.1:${port}${path}`);
    this.waiting = new Map(); this.id = 0; this.targets = new Map(); this.crashed = new Set();
    await new Promise((yes, no) => { this.ws.onopen = yes; this.ws.onerror = no; });
    this.ws.onmessage = e => {
      const m = JSON.parse(e.data);
      if (m.id) { const w = this.waiting.get(m.id); this.waiting.delete(m.id); if (w) m.error ? w.no(new Error(m.error.message)) : w.yes(m.result); return; }
      if (m.method === 'Target.targetCreated' || m.method === 'Target.targetInfoChanged') this.targets.set(m.params.targetInfo.targetId, m.params.targetInfo);
      if (m.method === 'Target.targetDestroyed') this.targets.delete(m.params.targetId);
      if (m.method === 'Target.targetCrashed') this.crashed.add(m.params.targetId);
      if (m.method === 'Page.javascriptDialogOpening') this.send('Page.handleJavaScriptDialog', { accept: false }, m.sessionId).catch(() => {});
    };
    await this.send('Target.setDiscoverTargets', { discover: true });
  }
  send(method, params = {}, sessionId, limit = 20000) {
    return new Promise((yes, no) => {
      const id = ++this.id;
      const t = setTimeout(() => { this.waiting.delete(id); no(new Error('no answer to ' + method)); }, limit);
      this.waiting.set(id, { yes: v => { clearTimeout(t); yes(v); }, no: e => { clearTimeout(t); no(e); } });
      try { this.ws.send(JSON.stringify({ id, method, params, sessionId })); } catch (e) { clearTimeout(t); this.waiting.delete(id); no(e); }
    });
  }
  async stop() {
    try { await this.send('Browser.close', {}, undefined, 3000); } catch {}
    await sleep(200);
    try { this.child.kill('SIGKILL'); } catch {}
    for (let i = 0; i < 5; i++) { try { rmSync(this.dir, { recursive: true, force: true }); break; } catch { await sleep(300); } }
  }
}

const READ = 'window.__wpt_answer';

function look(b, url) {
  const all = execSync('ps -axo pid,pcpu,etime,rss,args').toString().split('\n').filter(x => x.includes(b.dir) && !x.includes('ps -axo'));
  const l = all.map(x => { const m = x.trim().match(/^(\d+)\s+([\d.]+)\s+(\S+)\s+(\d+)\s+(.*)$/); return m && { pid: +m[1], cpu: +m[2], age: m[3], mb: Math.round(m[4] / 1024), type: (m[5].match(/--type=([\w-]+)/) ?? [, 'browser'])[1] }; }).filter(Boolean);
  console.log('#### no answer:', url, JSON.stringify(l.map(x => [x.type, x.pid, x.cpu, x.age, x.mb])));
  for (const x of l.filter(x => x.type.startsWith('gpu') || x.cpu > 15 || x.type === 'renderer').slice(0, 6)) {
    let s = ''; try { s = execSync(`sudo sample ${x.pid} 1 -mayDie 2>/dev/null`, { maxBuffer: 1e9 }).toString(); } catch (e) { console.log(String(e).slice(0, 100)); continue; }
    const body = s.slice(s.indexOf('Call graph:'), s.indexOf('Total number in stack'));
    for (const k of body.split(/\n(?=    \d+ Thread_)/).slice(1)) { const rows = k.split('\n'); if (!/CrGpuMain|CrRendererMain|CrBrowserMain|VT|Video|video|IOSurface|Encoder|Decoder/.test(k)) continue;
      console.log(`--- ${x.type} ${x.pid}: ` + rows.slice(0, +(process.env.ROWS ?? 45)).map(r => r.replace(/\s+\[0x[0-9a-f,x. ]+\]/g, '').replace(/^\s{4}/, '').slice(0, 190)).join('\n')); }
  }
}

async function one(b, url, long) {
  const before = new Set(b.targets.keys());
  const { targetId } = await b.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await b.send('Target.attachToTarget', { targetId, flatten: true });
  await b.send('Page.enable', {}, sessionId);
  await b.send('Emulation.setFocusEmulationEnabled', { enabled: true }, sessionId).catch(() => {});
  const end = Date.now() + (long ? LONG : SHORT);
  let answer = null;
  b.send('Page.navigate', { url: address(url) }, sessionId, 60000).catch(() => {});
  let pause = 25;
  while (Date.now() < end) {
    await sleep(pause); pause = Math.min(pause * 1.3, 250);
    if (b.dead) { answer = { crash: 'browser' }; break; }
    if (b.crashed.has(targetId)) { answer = { crash: 'page' }; break; }
    let v;
    try { v = await b.send('Runtime.evaluate', { expression: READ, returnByValue: true }, sessionId, 6000); } catch (e) { continue; }
    const text = v?.result?.value;
    if (text) { try { answer = JSON.parse(text); } catch { answer = { bad: text.slice(0, 200) }; } break; }
  }
  for (const id of [...b.targets.keys()]) {
    const t = b.targets.get(id);
    if (!before.has(id) && t?.type === 'page') b.send('Target.closeTarget', { targetId: id }, undefined, 4000).catch(() => {});
  }
  if (!answer && looks-- > 0) look(b, url);
  if (!answer) return { timeout: 1 };
  if (answer.crash || answer.bad) return answer;
  // [address, status, message, stack, [[name, status, message, stack], ...]]
  return { s: answer[1], m: answer[2], t: answer[4].map(x => [x[0], x[1], x[2]]) };
}

let done = 0;
const t0 = Date.now();
async function worker(k) {
  const mine = list.filter((_, i) => i % WORKERS === k);
  let b = new Browser(), n = 0;
  await b.start();
  for (const [url, long] of mine) {
    if (Date.now() > until) break;
    // A fresh browser now and then, at the same places for every program.
    if (n && n % 150 === 0) { await b.stop(); b = new Browser(); await b.start(); }
    n++;
    try { results[url] = await one(b, url, long); } catch (e) { results[url] = { error: String(e.message ?? e) }; }
    if (b.dead || results[url].error || results[url].crash === 'browser') { await b.stop(); b = new Browser(); await b.start(); }
    done++;
    if (process.env.TELL) console.log(((Date.now() - t0) / 1000).toFixed(1), k, results[url].timeout ? 'TIMEOUT' : results[url].error ?? (results[url].crash ? 'CRASH' : `ok ${results[url].s} ${results[url].t.filter(x => x[1] === 0).length}/${results[url].t.length}`), url);
  }
  await b.stop();
}
const tick = setInterval(() => console.log(`${done}/${list.length} after ${Math.round((Date.now() - t0) / 1000)} s`), 20000);
await Promise.all([...Array(WORKERS).keys()].map(worker));
clearInterval(tick);
writeFileSync(outFile, JSON.stringify(results));
const v = Object.values(results);
console.log(`${v.length} pages in ${Math.round((Date.now() - t0) / 1000)} s, timeouts ${v.filter(x => x.timeout).length}, crashes ${v.filter(x => x.crash).length}, errors ${v.filter(x => x.error).length}`);
process.exit(0);
