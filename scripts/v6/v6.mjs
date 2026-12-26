// v6.mjs <out.json> <chrome|firefox> <program> <stun url,…> [flags]: one visit; the page posts what it read about its call addresses
import http from 'node:http'; import { spawn } from 'node:child_process'; import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path';
const [out, kind, program, urls, ...rest] = process.argv.slice(2), flags = rest.filter(Boolean), probe = readFileSync(new URL('./probe.js', import.meta.url), 'utf8'), dir = mkdtempSync(join(tmpdir(), 'v6-'));
const page = `<!doctype html><title>v6</title><script>(${probe.trim().replace(/;$/, '')})(${JSON.stringify(urls.split(','))}).then(r => r, e => ({ error: String(e) })).then(r => fetch('/r', { method: 'POST', body: JSON.stringify(r) }))</script>`;
let child; const end = (r) => { writeFileSync(out, JSON.stringify(r)); child.kill('SIGKILL'); process.exit(0); };
const srv = http.createServer((q, s) => { if (q.method === 'POST') { let b = ''; q.on('data', (d) => b += d); q.on('end', () => { s.end(); end(JSON.parse(b)); }); } else { s.setHeader('content-type', 'text/html'); s.end(q.url === '/' ? page : ''); } });
srv.listen(0, '127.0.0.1', () => {
  const u = `http://127.0.0.1:${srv.address().port}/`;
  if (kind === 'firefox') writeFileSync(join(dir, 'user.js'), 'user_pref("browser.shell.checkDefaultBrowser", false);user_pref("browser.aboutwelcome.enabled", false);user_pref("datareporting.policy.dataSubmissionEnabled", false);user_pref("browser.startup.homepage_override.mstone", "ignore");');
  child = spawn(program, kind === 'firefox' ? ['-no-remote', '-profile', dir, ...flags, u] : [`--user-data-dir=${dir}`, '--no-first-run', '--no-default-browser-check', '--password-store=basic', ...flags, u], { stdio: 'ignore' });
  setTimeout(() => end({ error: 'no answer' }), 60000);
});
