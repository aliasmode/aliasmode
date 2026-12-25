// ghead.mjs <stock chrome>: the four X-Browser headers this Chrome sends to Google's sites (patch 0208). Every name resolves to this computer, nothing reaches Google.
import { spawn } from 'node:child_process'; import { createServer } from 'node:http'; import { mkdtempSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path';
const exe = process.argv[2]; let done; const got = new Promise((r) => { done = r; });
const server = createServer((q, a) => {
  const x = Object.fromEntries(q.rawHeaders.map((v, i) => (i % 2 ? null : [v, q.rawHeaders[i + 1]])).filter((e) => e && /^(x-browser|user-agent$|sec-ch-ua)/i.test(e[0])));
  a.setHeader('Content-Type', 'text/html');
  if (q.url === '/start') { a.end('<!doctype html><title>x</title><script>navigator.userAgentData.getHighEntropyValues(["fullVersionList"]).then(v=>fetch("/v?"+encodeURIComponent(JSON.stringify(v.fullVersionList))))</script>'); done.h = x; }
  else if (q.url.startsWith('/v?')) { a.end(); done({ headers: done.h, versions: JSON.parse(decodeURIComponent(q.url.slice(3))) }); } else a.end();
});
await new Promise((r) => server.listen(0, '127.0.0.1', r)); const port = server.address().port;
const dir = mkdtempSync(join(tmpdir(), 'ghead-')); const origin = `http://ad.doubleclick.net:${port}`;
const p = spawn(exe, [`--user-data-dir=${dir}`, '--no-first-run', '--no-default-browser-check', '--host-resolver-rules=MAP * 127.0.0.1', '--disable-features=LocalNetworkAccessChecks', `--unsafely-treat-insecure-origin-as-secure=${origin}`, '--password-store=basic', '--use-mock-keychain', ...(process.platform === 'linux' ? ['--no-sandbox'] : []), `${origin}/start`], { stdio: 'ignore' });
const late = setTimeout(() => { console.log(JSON.stringify({ error: 'no visit in 60 s' })); p.kill(); process.exit(1); }, 60000);
const r = await got; clearTimeout(late); const h = r.headers; const v = r.versions.find((b) => b.brand === 'Google Chrome')?.version;
console.log(JSON.stringify({ platform: h['sec-ch-ua-platform'], version: v, ua: h['User-Agent'], channel: h['X-Browser-Channel'], year: h['X-Browser-Year'], validation: h['X-Browser-Validation'], copyright: h['X-Browser-Copyright'] }));
p.kill(); server.close(); setTimeout(() => process.exit(0), 500);
