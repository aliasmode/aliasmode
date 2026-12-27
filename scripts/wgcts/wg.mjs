// Runs the public WebGPU tests (gpuweb/cts, built "out" folder) in a browser without any automation: a page of our own server loads each test file and sends the answers back.
// usage: node wg.mjs <out folder> <list.json> <out.json> <chromium|firefox> <program> [flags... | config.json]
// env: WORKERS (3), FROM, TO, SHORT (seconds per page, 30), LONG (90), PER (pages per browser start, 150), LIMIT (seconds for the run)
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, normalize, extname } from 'node:path';

const [root, listFile, outFile, kind, exe, ...rest] = process.argv.slice(2);
const N = (k, d) => +(process.env[k] ?? d), WORKERS = N('WORKERS', 3), SHORT = N('SHORT', 30) * 1000, LONG = N('LONG', 90) * 1000, PER = N('PER', 150), until = Date.now() + N('LIMIT', 1e6) * 1000;
const list = JSON.parse(readFileSync(listFile, 'utf8')).slice(N('FROM', 0), process.env.TO ? +process.env.TO : undefined);
const sleep = ms => new Promise(r => setTimeout(r, ms)), results = {}, key = r => r[0] + '#' + r[1];
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.webm': 'video/webm', '.mp4': 'video/mp4', '.ogv': 'video/ogg', '.vert': 'text/plain', '.frag': 'text/plain', '.wasm': 'application/wasm', '.bmp': 'image/bmp', '.webp': 'image/webp', '.txt': 'text/plain' };
const workers = [];
const PAGE = `<!doctype html><title>cts</title><body><script type="module">
import { DefaultTestFileLoader } from '/cts/common/internal/file_loader.js'; import { parseQuery } from '/cts/common/internal/query/parseQuery.js'; import { Logger } from '/cts/common/internal/logging/logger.js'; import { globalTestConfig } from '/cts/common/framework/test_config.js';
const W = new URLSearchParams(location.search).get('w'), T = new URLSearchParams(location.search).get('t'), loader = new DefaultTestFileLoader(); let now = '', ran = 0;
setInterval(() => fetch('/beat?w=' + W + '&n=' + ran), 4000);
for (;;) { const r = await fetch('/next?w=' + W + '&t=' + T).then(x => x.json()); if (!r) { document.title = 'end'; break; }
  const n = { pass: 0, skip: 0, warn: 0, fail: 0 }, other = {}, t0 = performance.now(), log = new Logger(); let cut = 0;
  try { for (const c of await loader.loadCases(parseQuery(r.path + ':*'))) { const name = c.query.toString(), [rec, res] = log.record(name); now = name; if (performance.now() - t0 > r.limit) { cut++; continue; }
      await c.run(rec, []); ran++; n[res.status] = (n[res.status] || 0) + 1; if (res.status !== 'pass') other[name.slice(r.path.length + 1)] = res.status + (res.status === 'skip' ? '' : ' ' + String(res.logs?.map(l => l.toJSON()).filter(x => !/INFO: subcase ran\\s*$/.test(x)).slice(0, 4).join(' | ')).slice(0, 2500)); } }
  catch (e) { other['?'] = 'fail file: ' + String(e).slice(0, 300); n.fail++; }
  await fetch('/done', { method: 'POST', body: JSON.stringify({ w: W, key: r.key, how: cut ? 'cut ' + cut : 'finished', ...n, other, ms: Math.round(performance.now() - t0) }) }); }
</script></body>`;
let next = 0;
const server = createServer((q, s) => {
  const u = new URL(q.url, 'http://x');
  if (u.pathname === '/run') { s.setHeader('content-type', 'text/html'); return s.end(PAGE); }
  if (u.pathname === '/next') { const w = workers[+u.searchParams.get('w')]; w.seen = Date.now(); s.setHeader('content-type', 'application/json');
    if (+u.searchParams.get('t') !== w.turn || w.count >= PER || next >= list.length || Date.now() > until) { w.end = true; return s.end('null'); }
    const r = list[next++]; w.count++; w.now = r; w.limit = LONG; return s.end(JSON.stringify({ path: r[0], version: r[1], key: key(r), limit: w.limit })); }
  if (u.pathname === '/done') { let t = ''; q.on('data', d => t += d); q.on('end', () => { const m = JSON.parse(t); results[m.key] = { how: m.how, pass: m.pass, fail: m.fail, skip: m.skip, warn: m.warn, other: m.other, ms: m.ms }; const w = workers[+m.w]; w.seen = Date.now(); w.now = null; s.end('ok'); }); return; }
  if (u.pathname === '/beat') { const w = workers[+u.searchParams.get('w')]; if (w.ran !== u.searchParams.get('n')) { w.ran = u.searchParams.get('n'); w.seen = Date.now(); } return s.end('ok'); }
  if (u.pathname.startsWith('/cts/')) { const f = normalize(join(root, decodeURIComponent(u.pathname.slice(5)))); if (!f.startsWith(normalize(root)) || !existsSync(f) || !statSync(f).isFile()) { s.statusCode = 404; return s.end(); }
    const b = readFileSync(f); s.setHeader('content-type', TYPES[extname(f)] ?? 'application/octet-stream'); s.setHeader('accept-ranges', 'bytes'); const g = /^bytes=(\d+)-(\d*)$/.exec(q.headers.range ?? '');
    if (g) { const a = +g[1], z = g[2] ? +g[2] : b.length - 1; s.statusCode = 206; s.setHeader('content-range', `bytes ${a}-${z}/${b.length}`); return s.end(b.subarray(a, z + 1)); } return s.end(b); }
  s.statusCode = 404; s.end();
});
await new Promise(r => server.listen(0, '127.0.0.1', r)); const port = server.address().port;
const PREFS = { 'browser.shell.checkDefaultBrowser': false, 'browser.aboutwelcome.enabled': false, 'datareporting.policy.dataSubmissionEnabled': false, 'termsofuse.bypassNotification': true, 'browser.preonboarding.enabled': false, 'trailhead.firstrun.didSeeAboutWelcome': true, 'browser.startup.homepage_override.mstone': 'ignore', 'app.update.enabled': false, 'media.autoplay.default': 0, 'network.captive-portal-service.enabled': false, 'network.connectivity-service.enabled': false, 'app.normandy.enabled': false, 'messaging-system.rsexperimentloader.enabled': false, 'network.proxy.type': 0, 'browser.startup.page': 0, 'browser.sessionstore.resume_from_crash': false, 'webgl.max-contexts': 32 };
function start(w) {
  w.dir = mkdtempSync(join(tmpdir(), 'glcts-')); w.turn++; w.count = 0; w.end = false; w.now = null; w.seen = Date.now(); const url = `http://127.0.0.1:${port}/run?w=${w.i}&t=${w.turn}`;
  if (kind === 'firefox') {
    const c = rest[0] ? JSON.parse(readFileSync(rest[0], 'utf8')) : null, prefs = { ...PREFS, ...(c?.prefs ?? {}), ...JSON.parse(process.env.PREFS ?? '{}') }, env = { ...process.env, MOZ_CRASHREPORTER_DISABLE: '1', MOZ_HEADLESS_WIDTH: '1920', MOZ_HEADLESS_HEIGHT: '1080' };
    if (c) { const J = JSON.stringify(c.config ?? c); for (let i = 0; i * 30000 < J.length; i++) env['CAMOU_CONFIG_' + (i + 1)] = J.slice(i * 30000, (i + 1) * 30000); }
    writeFileSync(join(w.dir, 'user.js'), Object.entries(prefs).map(([k, v]) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join('\n'));
    w.child = spawn(exe, ['--profile', w.dir, '--no-remote', ...(process.env.HEADED ? [] : ['--headless']), url], { stdio: 'ignore', env });
  } else w.child = spawn(exe, [`--user-data-dir=${w.dir}`, '--no-first-run', '--no-default-browser-check', ...(process.env.HEADED ? [] : ['--headless=new', '--remote-debugging-port=0']), '--autoplay-policy=no-user-gesture-required', '--disable-field-trial-config', '--disable-background-networking', '--disable-component-update', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', ...(process.platform === 'linux' ? ['--no-sandbox', '--password-store=basic'] : []), ...(process.platform === 'darwin' ? ['--use-mock-keychain'] : []), ...rest, url], { stdio: 'ignore' });
  w.dead = false; w.child.on('exit', () => { w.dead = true; });
}
async function stop(w) { try { process.platform === 'win32' ? spawn('taskkill', ['/PID', String(w.child.pid), '/T', '/F'], { stdio: 'ignore' }) : w.child.kill('SIGTERM'); } catch {} for (let i = 0; i < 20 && !w.dead; i++) await sleep(150); try { w.child.kill('SIGKILL'); } catch {} await sleep(400); for (let i = 0; i < 5; i++) { try { rmSync(w.dir, { recursive: true, force: true }); break; } catch { await sleep(400); } } }
const save = () => writeFileSync(outFile, JSON.stringify(results));
await Promise.all(Array.from({ length: WORKERS }, async (_, i) => { const w = workers[i] = { i, turn: 0 }; await sleep(i * 700);
  while (next < list.length && Date.now() < until) { start(w);
    while (!w.end && !w.dead) { await sleep(300); if (w.now && Date.now() - w.seen > w.limit + 15000) { results[key(w.now)] = { how: 'browser hangs', pass: 0, fail: 0, skip: 0, warn: 0, other: {} }; break; } if (!w.now && Date.now() - w.seen > 60000) break; if (Date.now() > until + 5000) break; }
    if (w.dead && w.now) results[key(w.now)] = { how: 'browser ended', pass: 0, fail: 0, skip: 0, warn: 0, other: {} };
    await stop(w); save(); } }));
save(); const v = Object.values(results), c = {}; for (const r of v) { for (const k of ['pass', 'skip', 'warn', 'fail']) c[k] = (c[k] ?? 0) + (r[k] ?? 0); if (r.how !== 'finished') c[r.how] = (c[r.how] ?? 0) + 1; } console.log(outFile, v.length, 'of', list.length, JSON.stringify(c)); server.close(); process.exit(0);
