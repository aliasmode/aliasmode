// allh.mjs <chrome> [flags]: every header of a page load, a script fetch and an image from a Google address (all names resolve to this computer), as JSON
import { spawn } from 'node:child_process'; import { createServer } from 'node:http'; import { mkdtempSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path';
const [exe, ...flags] = process.argv.slice(2); const seen = {}; let done; const got = new Promise((r) => { done = r; });
const server = createServer((q, a) => {
  const u = q.url.split('?')[0]; seen[u] ??= q.rawHeaders.map((v, i) => (i % 2 ? null : [v, q.rawHeaders[i + 1]])).filter(Boolean);
  if (u === '/start') { a.setHeader('Content-Type', 'text/html'); a.end(`<!doctype html><title>x</title><img src=/img><script>const w=${Number(process.env.WAIT ?? 3000)};setTimeout(()=>fetch('/fetch').then(()=>fetch('/end')),w)</script>`); }
  else { a.end('x'); if (u === '/end') done(); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r)); const port = server.address().port; const origin = `http://www.google.com:${port}`;
const dir = mkdtempSync(join(tmpdir(), 'allh-'));
const p = spawn(exe, [`--user-data-dir=${dir}`, '--no-first-run', '--no-default-browser-check', '--host-resolver-rules=MAP * 127.0.0.1', '--disable-features=LocalNetworkAccessChecks,HttpsUpgrades,HttpsFirstBalancedMode', '--password-store=basic', '--use-mock-keychain', ...(process.platform === 'linux' ? ['--no-sandbox'] : []), ...flags, `${origin}/start`], { stdio: 'ignore', env: { ...process.env, GOOGLE_API_KEY: 'no', GOOGLE_DEFAULT_CLIENT_ID: 'no', GOOGLE_DEFAULT_CLIENT_SECRET: 'no' } });
const late = setTimeout(() => { console.log(JSON.stringify({ error: 'no visit', seen: Object.keys(seen) })); p.kill(); process.exit(1); }, 60000);
await got; clearTimeout(late); console.log(JSON.stringify(seen)); p.kill(); server.close(); setTimeout(() => process.exit(0), 500);
