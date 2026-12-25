// node fallback.mjs <chrome> [flags]: the font that draws each character, by the browser's own answer
import { spawn } from "node:child_process"; import { createServer } from "node:http"; import { mkdtempSync, readFileSync, existsSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path";
const [exe, ...flags] = process.argv.slice(2); const dir = mkdtempSync(join(tmpdir(), "fb-"));
const srv = createServer((q, r) => { r.setHeader("content-type", "text/html; charset=utf-8"); r.end("<!doctype html><title>x</title><body></body>"); }).listen(0, "127.0.0.1"); await new Promise(r => srv.on("listening", r)); const url = `http://127.0.0.1:${srv.address().port}/`;
const p = spawn(exe, [...(process.env.SANDBOX ? [] : ["--no-sandbox"]), `--user-data-dir=${dir}`, "--no-first-run", "--no-default-browser-check", "--remote-debugging-port=0", ...flags, url], { stdio: "ignore", env: process.env });
let port; for (let i = 0; i < 100 && !port; i++) { await new Promise(r => setTimeout(r, 200)); const f = join(dir, "DevToolsActivePort"); if (existsSync(f)) port = readFileSync(f, "utf8").split("\n")[0]; }
let t; for (let i = 0; i < 50 && !t; i++) { t = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(x => x.type === "page" && x.url === url && x.title === "x"); if (!t) await new Promise(r => setTimeout(r, 200)); }
const v = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r); let id = 0; const w = new Map(); ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id) { w.get(m.id)(m); w.delete(m.id); } };
const send = (method, params = {}) => new Promise(r => { w.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
const ev = async x => { const r = await send("Runtime.evaluate", { expression: x, awaitPromise: true, returnByValue: true, userGesture: true }); return r.result.exceptionDetails ? { error: r.result.exceptionDetails.exception?.description } : r.result.result.value; };
await send("DOM.enable"); await send("CSS.enable");
const out = { browser: v.Browser, os: v["User-Agent"] };
await send("Browser.grantPermissions", { permissions: ["localFonts"] });
out.local = await ev(`(async()=>{try{const l=await queryLocalFonts();return l.map(f=>[f.family,f.fullName,f.postscriptName,f.style].join("|"))}catch(e){return String(e)}})()`);
const names = [], fontOf = n => { let i = names.indexOf(n); if (i < 0) i = names.push(n) - 1; return i; };
async function ask(cps, style, lang, from = 0) { // font of each code point
  const R = []; const N = 500;
  for (let k = 0; k < cps.length; k += N) {
    const part = cps.slice(k, k + N);
    await ev(`document.body.innerHTML=${JSON.stringify(part)}.map((c,i)=>'<p lang="${lang}" style="margin:0;font:'+(${from}?(${from}+(${k}+i)/100).toFixed(2)+'px ':'')+'${style}">&#'+c+';</p>').join("");document.body.offsetHeight`);
    const doc = await send("DOM.getDocument", { depth: 1 }); const q = await send("DOM.querySelectorAll", { nodeId: doc.result.root.nodeId, selector: "p" });
    const a = await Promise.all(q.result.nodeIds.map(n => send("CSS.getPlatformFontsForNode", { nodeId: n })));
    a.forEach((x, i) => R.push([part[i], fontOf((x.result?.fonts || []).map(f => f.familyName + "/" + f.postScriptName).join("+") || "-")]));
  }
  const r = []; for (const [c, f] of R) { const l = r[r.length - 1]; if (l && l[2] === f) { l[1] = c; l[3]++; } else r.push([c, c, f, 1]); } return r;
}
const LIM = +(process.env.LIMIT || 1e9); const T0 = Date.now(), lap = x => console.error(((Date.now() - T0) / 1000).toFixed(1), x); const all = [], han = [];
for (let c = 0xa0; c < 0x323b0; c++) { const s = String.fromCodePoint(c); if (/[\p{Cn}\p{Co}\p{Cs}\p{Cc}]/u.test(s)) continue; if (/\p{Script=Han}/u.test(s)) { if (c < 0x3400 || c % 64 === 0 || (c > 0xf900 && c < 0xfb00)) han.push(c); continue; } if (c >= 0xac00 && c <= 0xd7a3 && c % 64) continue; all.push(c); }
if (all.length > LIM) all.length = LIM; out.count = [all.length, han.length];
lap("start"); const PART = process.env.PART || "abc"; if (PART.includes("a")) out.arial = await ask(all, "20px Arial", "en"); lap("arial"); if (PART.includes("b")) { out.times = await ask(all, "20px Times New Roman", "en"); out.bold = await ask(all.filter((c, i) => i % 7 === 0), "bold 20px Arial", "en"); out.italic = await ask(all.filter((c, i) => i % 7 === 0), "italic 20px Arial", "en"); out.mono = await ask(all.filter((c, i) => i % 7 === 0), "20px Consolas", "en"); }
lap("fonts"); if (PART.includes("c")) for (const l of ["en", "zh-CN", "zh-TW", "zh-HK", "ja", "ko"]) out["han-" + l] = await ask(han, "20px Arial", l);
lap("han"); if (PART.includes("c")) for (const l of ["ar", "fa", "he", "th", "hi", "ta", "ru", "vi", "sr", "ja", "zh-CN"]) out["lang-" + l] = await ask(all.filter((c, i) => i % 11 === 0), "20px Arial", l);
if (PART.includes("u")) for (const [k, f] of [["ui", "system-ui"], ["sans", "Arial"], ["serif", "Times New Roman"], ["mono", "Courier New"]]) { out[k] = await ask(all, "20px " + f, "en"); out[k + "-han"] = await ask(han, f, "en", 20); lap(k); }
lap("end"); out.names = names; const s = JSON.stringify(out); for (let i = 0; i < s.length; i += 30000) console.log("OSP " + JSON.stringify({ w: process.env.WHO || "x", i: i / 30000, p: s.slice(i, i + 30000) })); p.kill("SIGKILL"); process.exit(0);
