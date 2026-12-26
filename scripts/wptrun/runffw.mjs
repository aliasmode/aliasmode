// Runs pages of the public web-platform tests in one Firefox and writes every answer (same form as run.mjs).
// usage: node runff.mjs <firefox program> <list.json> <out.json> [app.env.json]   env: WORKERS, FROM, TO, SHORT, LONG, LIMIT, HEADED
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// Node's own client stops to receive after some hundred pages, so the package `ws` when it is there.
const WS = await import('ws').then(m => m.WebSocket, () => WebSocket);

const [exe, listFile, outFile, envFile] = process.argv.slice(2);
const WORKERS = +(process.env.WORKERS ?? 4);
const SHORT = +(process.env.SHORT ?? 11) * 1000, LONG = +(process.env.LONG ?? 16) * 1000;
let list = JSON.parse(readFileSync(listFile, 'utf8'));
list = list.slice(+(process.env.FROM ?? 0), +(process.env.TO ?? list.length));
const HTTP = 'http://web-platform.test:8000', HTTPS = 'https://web-platform.test:8443', H2 = 'https://web-platform.test:9000';
const until = Date.now() + +(process.env.LIMIT ?? 100000) * 1000;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const extra = envFile ? JSON.parse(readFileSync(envFile, 'utf8')) : {};
const results = {};
const PREFS = { 'network.dns.forceResolve': '127.0.0.1', 'network.proxy.type': 0, 'browser.shell.checkDefaultBrowser': false, 'browser.aboutwelcome.enabled': false,
  'datareporting.policy.dataSubmissionEnabled': false, 'termsofuse.bypassNotification': true, 'browser.preonboarding.enabled': false, 'trailhead.firstrun.didSeeAboutWelcome': true,
  'browser.startup.homepage_override.mstone': 'ignore', 'app.update.enabled': false, 'dom.disable_open_during_load': false, 'media.autoplay.default': 0, 'browser.startup.page': 0,
  'dom.file.createInChild': true, 'remote.prefs.recommended': false, 'browser.tabs.warnOnClose': false, 'network.captive-portal-service.enabled': false, 'network.connectivity-service.enabled': false,
  'dom.ipc.processPrelaunch.enabled': true, 'app.normandy.enabled': false, 'messaging-system.rsexperimentloader.enabled': false, 'network.dns.disablePrefetch': true };

function address(url) {
  const flags = url.split('?')[0].split('#')[0].split('/').pop().split('.').slice(1);
  return (flags.includes('h2') ? H2 : flags.includes('https') || flags.includes('serviceworker') ? HTTPS : HTTP) + url;
}

class Browser {
  async start() {
    this.dir = mkdtempSync(join(tmpdir(), 'wptrunff-'));
    writeFileSync(join(this.dir, 'user.js'), Object.entries(PREFS).map(([k, v]) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join('\n'));
    this.child = spawn(exe, ['--remote-debugging-port=0', '--profile', this.dir, '--no-remote', ...(process.env.HEADED ? [] : ['--headless']), ...(process.env.FFARGS ?? '').split(' ').filter(Boolean), 'about:blank'],
      { stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, ...extra, MOZ_HEADLESS_WIDTH: '1920', MOZ_HEADLESS_HEIGHT: '1080', MOZ_CRASHREPORTER_DISABLE: '1' } });
    this.dead = false; this.waiting = new Map(); this.id = 0;
    this.child.on('exit', () => { this.dead = true; for (const w of this.waiting.values()) w.no(new Error('browser ended')); });
    const ws = await new Promise((yes, no) => {
      let text = ''; const t = setTimeout(() => { clearInterval(look); no(new Error('no start: ' + text.slice(-200))); }, 60000);
      // On Windows a browser has no console: the port stands in a file of the profile too.
      const look = setInterval(() => { try { const p = JSON.parse(readFileSync(join(this.dir, 'WebDriverBiDiServer.json'), 'utf8')); clearInterval(look); clearTimeout(t); yes(`ws://${p.ws_host}:${p.ws_port}`); } catch {} }, 250);
      this.child.stderr.on('data', d => { text += d; const m = /WebDriver BiDi listening on (ws:\S+)/.exec(text); if (m) { clearTimeout(t); yes(m[1]); } if (text.length > 1e6) text = text.slice(-1000); });
    });
    this.ws = new WS(ws + '/session');
    await new Promise((yes, no) => { this.ws.onopen = yes; this.ws.onerror = no; });
    this.ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id) { const w = this.waiting.get(m.id); this.waiting.delete(m.id); if (w) m.type === 'error' ? w.no(new Error(m.error + ': ' + m.message)) : w.yes(m.result); } };
    await this.send('session.new', { capabilities: { alwaysMatch: { acceptInsecureCerts: true, unhandledPromptBehavior: { default: 'dismiss' } } } }, 60000);
  }
  send(method, params = {}, limit = 20000) {
    return new Promise((yes, no) => {
      const id = ++this.id, t = setTimeout(() => { this.waiting.delete(id); no(new Error('no answer to ' + method)); }, limit);
      this.waiting.set(id, { yes: v => { clearTimeout(t); yes(v); }, no: e => { clearTimeout(t); no(e); } });
      try { this.ws.send(JSON.stringify({ id, method, params })); } catch (e) { clearTimeout(t); this.waiting.delete(id); no(e); }
    });
  }
  async stop() {
    try { await this.send('browser.close', {}, 4000); } catch {}
    await sleep(300); try { this.child.kill('SIGKILL'); } catch {}
    for (let i = 0; i < 6; i++) { try { rmSync(this.dir, { recursive: true, force: true }); break; } catch { await sleep(300); } }
  }
}

async function one(b, url, long) {
  const before = (await b.send('browsingContext.getTree', { maxDepth: 0 })).contexts.map(c => c.context);
  const { context } = await b.send('browsingContext.create', { type: 'tab' });
  const end = Date.now() + (long ? LONG : SHORT);
  let answer = null, pause = 30;
  b.send('browsingContext.navigate', { context, url: address(url), wait: 'none' }, 60000).catch(() => {});
  while (Date.now() < end) {
    await sleep(pause); pause = Math.min(pause * 1.3, 250);
    if (b.dead) { answer = { crash: 'browser' }; break; }
    let v;
    try { v = await b.send('script.evaluate', { expression: 'globalThis.__wpt_answer', target: { context }, awaitPromise: false }, 6000); } catch (e) { if (/no such frame/.test(e.message) && !b.dead) { answer = { crash: 'page' }; break; } continue; }
    const text = v?.result?.type === 'string' ? v.result.value : null;
    if (text) { try { answer = JSON.parse(text); } catch { answer = { bad: text.slice(0, 200) }; } break; }
  }
  if (!b.dead) {
    const after = await b.send('browsingContext.getTree', { maxDepth: 0 }).catch(() => ({ contexts: [] }));
    for (const c of after.contexts) if (!before.includes(c.context)) b.send('browsingContext.close', { context: c.context, promptUnload: false }, 4000).catch(() => {});
  }
  if (!answer) return { timeout: 1 };
  if (answer.crash || answer.bad) return answer;
  return { s: answer[1], m: answer[2], t: answer[4].map(x => [x[0], x[1], x[2]]) };
}

async function fresh() {
  for (let i = 0; ; i++) {
    const b = new Browser();
    try { await b.start(); return b; } catch (e) { console.log(`start failed: ${e.message}`.slice(0, 200)); try { b.child.kill('SIGKILL'); } catch {} if (i === 5) throw e; await sleep(5000); }
  }
}

let done = 0;
const t0 = Date.now();
async function worker(k) {
  const mine = list.filter((_, i) => i % WORKERS === k);
  let b = await fresh(), n = 0;
  for (const [url, long] of mine) {
    if (Date.now() > until) break;
    if (n && n % 150 === 0) { await b.stop(); b = await fresh().catch(() => null); if (!b) return; }
    n++;
    try { results[url] = await one(b, url, long); } catch (e) { results[url] = b.dead ? { crash: 'browser' } : { error: String(e.message ?? e) }; }
    if (b.dead || results[url].error || results[url].crash === 'browser') { await b.stop(); b = await fresh().catch(() => null); if (!b) return; }
    done++;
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
