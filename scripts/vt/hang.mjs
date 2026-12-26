// node hang.mjs <name> <browser> <page path> [flags...]: opens one page of the web-platform tests; when it does not
// answer in WAIT ms, prints the load of the browser's processes and stack samples of the busy ones.
import { spawn, execSync } from 'node:child_process'; import { mkdtempSync, readFileSync, existsSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path';
const [name, exe, path, ...flags] = process.argv.slice(2), sleep = ms => new Promise(r => setTimeout(r, ms)), WAIT = +(process.env.WAIT ?? 12000);
const dir = mkdtempSync(join(tmpdir(), 'hang-'));
const child = spawn(exe, [`--user-data-dir=${dir}`, '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check', '--autoplay-policy=no-user-gesture-required', '--disable-popup-blocking', '--ignore-certificate-errors', '--host-resolver-rules=MAP *.test 127.0.0.1', '--disable-field-trial-config', '--disable-background-networking', '--disable-component-update', '--use-mock-keychain', ...flags, 'about:blank'], { stdio: 'ignore' });
const f = join(dir, 'DevToolsActivePort'); for (let i = 0; i < 300 && !existsSync(f); i++) await sleep(100); await sleep(100);
const [port, p] = readFileSync(f, 'utf8').trim().split('\n'); const ws = new WebSocket(`ws://127.0.0.1:${port}${p}`); await new Promise(r => ws.onopen = r);
const w = new Map(); let id = 0; ws.onmessage = e => { const m = JSON.parse(e.data); w.get(m.id)?.(m); w.delete(m.id); };
const send = (method, params = {}, sessionId, ms = 5000) => Promise.race([new Promise(r => { w.set(++id, r); ws.send(JSON.stringify({ id, method, params, sessionId })); }), sleep(ms).then(() => ({ late: method }))]);
const pages = (process.env.BEFORE ? process.env.BEFORE.split(' ') : []).concat(path);
const load = () => { const l = execSync('ps -axo pid,pcpu,rss,args').toString().split('\n').filter(x => x.includes(dir) || (x.includes('--type=') && x.includes(exe.split('/').slice(-4, -3)[0]))); return l.map(x => { const m = x.trim().match(/^(\d+)\s+([\d.]+)\s+(\d+)\s+(.*)$/); return m && { pid: +m[1], cpu: +m[2], mb: Math.round(m[3] / 1024), type: (m[4].match(/--type=([\w-]+)/) ?? [, 'browser'])[1] + ((m[4].match(/--utility-sub-type=([\w.]+)/) ?? [, ''])[1]) }; }).filter(Boolean); };
console.log('==', name, '|', pages.join(' then '));
for (const u of pages) {
  const t0 = Date.now(); const { result: { targetId } } = await send('Target.createTarget', { url: 'about:blank' }); const { result: { sessionId } } = await send('Target.attachToTarget', { targetId, flatten: true });
  const pe = await send('Page.enable', {}, sessionId); if (pe.late) console.log('   no answer to Page.enable');
  await send('Emulation.setFocusEmulationEnabled', { enabled: true }, sessionId); send('Page.navigate', { url: 'https://web-platform.test:8443' + u }, sessionId, 60000);
  let a = null, looked = false; while (Date.now() - t0 < WAIT + 14000 && !a) {
    await sleep(100); const v = await send('Runtime.evaluate', { expression: 'window.__wpt_answer', returnByValue: true }, sessionId, 3000); if (v.result?.result?.value) a = JSON.parse(v.result.result.value);
    if (!a && !looked && Date.now() - t0 > WAIT) { looked = true; const l = load(); console.log('   no answer yet:', JSON.stringify(l.map(x => [x.type, x.cpu, x.mb])));
      const st = await send('Runtime.evaluate', { expression: 'JSON.stringify([document.readyState, document.body && document.body.innerText.slice(0, 200)])', returnByValue: true }, sessionId, 3000); console.log('   page:', st.late ? 'main thread does not answer' : st.result?.result?.value);
      if (!process.env.QUIET) for (const x of l.filter(x => x.type.startsWith('gpu') || x.type === 'renderer' || x.type === 'browser').filter(x => x.type.startsWith('gpu') || x.cpu > 8)) { console.log('--- sample of', x.type, x.pid, x.cpu); try { const s = execSync(`sample ${x.pid} 2 -mayDie 2>/dev/null`, { maxBuffer: 1e9 }).toString(); const body = s.slice(s.indexOf('Call graph:'), s.indexOf('Total number in stack')); const blocks = body.split(/\n(?=    \d+ Thread_)/).slice(1); for (const b of blocks) { const rows = b.split('\n'); const idle = /mach_msg2_trap|__psynch_cvwait|kevent|semaphore_wait|__workq_kernreturn/.test(rows[rows.length - 2] ?? '') || /mach_msg2_trap|__psynch_cvwait|kevent64|__workq_kernreturn/.test(rows.at(-1)); if (idle && !/CrGpuMain|CrRendererMain|CrBrowserMain/.test(rows[0]) && rows.length < 30) continue; console.log(rows.slice(0, +(process.env.ROWS ?? 60)).map(r => r.replace(/\s+\[0x[0-9a-f,x. ]+\]/g, '').replace(/^\s{4}/, '').slice(0, 170)).join('\n')); } } catch (e) { console.log(String(e).slice(0, 200)); } }
    }
  }
  console.log('  ', u, a ? `answer after ${Date.now() - t0} ms: status ${a[1]}, ${a[4].filter(x => x[1] === 0).length} of ${a[4].length} pass` : 'NO ANSWER', );
  if (a && (a[2] || a[4].some(x => x[1] !== 0))) console.log('     ', a[2] ?? '', JSON.stringify(a[4].filter(x => x[1] !== 0).slice(0, 6)).slice(0, 700));
  await send('Target.closeTarget', { targetId });
}
child.kill('SIGKILL'); await sleep(300); process.exit(0);
