// node cookies.mjs <app checkout> <chromium|firefox> <browser program>: cookies of all kinds go into one profile, a save reads them,
// a restore writes them into a new profile, and the sites tell which cookies they get in both. Env FLAGS (Chromium), PREFS (Firefox), SHOW=1
import http from "node:http"; import https from "node:https"; import net from "node:net";
import { mkdtempSync, readFileSync } from "node:fs"; import { spawn } from "node:child_process"; import { createRequire } from "node:module";
const [app, engine, exe] = process.argv.slice(2), ff = engine === "firefox";
const pw = createRequire(`${app}/package.json`)("playwright-core"), worker = await import(`${app}/playwright-worker.mjs`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const later = new Date(Date.now() + 90 * 86400e3).toUTCString();
// Each line is one Set-Cookie header (latin1, so bytes above 7f go out as they are).
const ODD = ["plain=1", "nameless", "=emptyname", "empty=", 'quoted="a b, c"', "equals=a=b==", `json={"a":[1,2],"b":"c d"}`, "utf8=" + Buffer.from("grüße 你好").toString("latin1"),
  "latin=\xe9\xff", "tab=a\tb", "na me=space", "n(a)[m]{e}=1", Buffer.from("名").toString("latin1") + "=1", "__Host-id=1; Secure; Path=/", "__Secure-id=1; Secure", "__Http-id=1; Secure; HttpOnly", "__Host-Http-id=1; Secure; HttpOnly; Path=/",
  "path=1; Path=/a b", "path2=1; Path=/%7Euser/x", "path3=1; Path=/" + Buffer.from("ü").toString("latin1"), "dom=1; Domain=ownsiteb.com", "domdot=1; Domain=.ownsiteb.com", `until=1; Expires=${later}`, "long=1; Max-Age=99999999999", "dead=1; Max-Age=0",
  "none=1; SameSite=None; Secure", "noneplain=1; SameSite=None", "lax=1; SameSite=Lax", "strict=1; SameSite=Strict", "weird=1; SameSite=Whatever", "http=1; HttpOnly", "prio=1; Priority=High", "chips1=first; Secure; SameSite=None; Partitioned; Path=/", "big=" + "x".repeat(4090)];
const got = {}, order = {}; let step = "first"; const names = (h) => Buffer.from(h ?? "", "latin1").toString().split("; ").map((c) => c.split("=")[0]);
const site = (scheme) => (q, s) => {
  const host = q.headers.host.replace(/:.*/, ""), set = [], who = `${scheme}://${host}${q.url}`;
  got[`${step} ${who}`] = Buffer.from(q.headers.cookie ?? "", "latin1").toString().split("; ").sort(); order[`${step} ${who}`] = names(q.headers.cookie);
  if (q.url === "/again") set.push("lax=2; SameSite=Lax", "http=2; HttpOnly"); // changed values keep the place of the cookie
  if (q.url === "/set") set.push(...ODD, "who=top; Secure; SameSite=None; Path=/; Max-Age=9999999");
  if (q.url === "/plain") set.push("onlyhttp=1; Max-Age=999999", "port=1");
  if (q.url === "/frame" && step === "first") set.push("who=embedded; Secure; SameSite=None; Path=/; Max-Age=9999999", "chips=embedded; Secure; SameSite=None; Partitioned; Path=/; Max-Age=9999999", "chips1=embedded; Secure; SameSite=None; Partitioned; Path=/", "plainframe=embedded; Path=/; Max-Age=9999999");
  const body = q.url === "/page" ? `<iframe src="https://ownsiteb.com/frame"></iframe>` : q.url === "/set" ? `<script>document.cookie="js=1";document.cookie="onlyjs";document.cookie="jsuni=ü你";document.cookie="jspath=1;path=/set"</script>` : "";
  s.writeHead(200, { "content-type": "text/html; charset=utf-8", ...(set.length ? { "set-cookie": set } : {}) }); s.end(`<!doctype html><title>x</title>${body}`);
};
const H = http.createServer(site("http")), S = https.createServer({ key: readFileSync(new URL("https/key.pem", import.meta.url)), cert: readFileSync(new URL("https/cert.pem", import.meta.url)) }, site("https"));
const port = async (s) => { await new Promise((r) => s.listen(0, "127.0.0.1", r)); return s.address().port; }; const hp = await port(H), sp = await port(S);
const proxy = http.createServer((q, s) => { const u = new URL(q.url); if (!u.hostname.startsWith("ownsite")) { s.writeHead(502); return s.end(); }
  const r = http.request({ host: "127.0.0.1", port: hp, path: u.pathname, method: q.method, headers: q.headers }, (a) => { s.writeHead(a.statusCode, a.headers); a.pipe(s); }); r.on("error", () => s.destroy()); q.pipe(r); });
proxy.on("connect", (q, c) => { c.on("error", () => {}); if (!/^ownsite[ab]\.com:443$/.test(q.url)) { c.write("HTTP/1.1 502 Bad Gateway\r\n\r\n"); return c.end(); }
  const o = net.connect(sp, "127.0.0.1", () => { c.write("HTTP/1.1 200 OK\r\n\r\n"); o.pipe(c); c.pipe(o); }); o.on("error", () => c.destroy()); }); const pp = await port(proxy);
async function open() {
  const dir = mkdtempSync(process.env.OWNTMP ?? "/tmp/own-"); let browser, context, child;
  if (ff) { context = await pw.firefox.launchPersistentContext(dir, { executablePath: exe, headless: false, viewport: null, ignoreHTTPSErrors: true, proxy: { server: `http://127.0.0.1:${pp}` }, firefoxUserPrefs: process.env.PREFS ? JSON.parse(process.env.PREFS) : {} }); browser = context.browser(); }
  else { const debug = 9560 + Math.floor(Math.random() * 60); child = spawn(exe, [`--user-data-dir=${dir}`, `--remote-debugging-port=${debug}`, "--no-first-run", "--no-sandbox", "--password-store=basic", `--proxy-server=http://127.0.0.1:${pp}`, "--ignore-certificate-errors", "--fingerprint=77", `--fingerprint-platform=${process.env.CLAIM ?? "linux"}`, ...(process.env.FLAGS ?? "").split(" ").filter(Boolean), "about:blank"], { stdio: "ignore" });
    for (let i = 0; i < 60; i++) { await sleep(500); if (await fetch(`http://127.0.0.1:${debug}/json/version`).then((r) => r.ok).catch(() => false)) break; } browser = await worker.connectChromium(pw.chromium, `http://127.0.0.1:${debug}`, 20000); context = browser.contexts()[0]; }
  return { browser, context, async close() { await (ff ? context : browser).close().catch(() => {}); child?.kill(); } };
}
const visit = async (context, url) => { const p = await context.newPage(); await p.goto(url, { timeout: 15000 }).catch((x) => console.log("visit failed:", url, String(x.message).split("\n")[0].slice(0, 120))); await sleep(400); await p.close(); };
const LOOK = ["https://ownsiteb.com/set/x", "https://ownsiteb.com/a%20b/x", "https://ownsiteb.com/~user/x", "https://ownsiteb.com/%7Euser/x", "https://ownsiteb.com/%C3%BC/x", "http://ownsiteb.com/look", "https://ownsitea.com/page"];
const native = { nativeStorage: ff, originReadTimeoutMs: 8000 };
let b = await open(); await visit(b.context, "http://ownsiteb.com/plain"); await visit(b.context, "https://ownsiteb.com/set"); await visit(b.context, "https://ownsitea.com/page"); await visit(b.context, "https://ownsiteb.com/again");
step = "before"; for (const u of LOOK) await visit(b.context, u);
const saved = await worker.captureSession(b.browser, {}, native); await b.close(); const { cookies } = JSON.parse(saved);
console.log(`saved ${cookies.length} cookies`); const keyOf = (c) => `${c.domain} ${c.path} ${c.name}`; const seen = new Map(); for (const c of cookies) seen.set(keyOf(c), [...(seen.get(keyOf(c)) ?? []), `${c.value.slice(0, 20)} partition ${c.partitionKey ?? "-"}`]);
for (const [k, v] of seen) if (v.length > 1) console.log("  same name twice:", k, JSON.stringify(v)); if (process.env.SHOW) for (const c of cookies) console.log("  ", JSON.stringify(c).slice(0, 260));
b = await open(); const r = await worker.restoreSession(b.browser, b.context, { bundle: saved, urls: [] }, native).then(() => "restored", (x) => `FAILED ${x.message} ${JSON.stringify(x.detail ?? x.details ?? {})}`); console.log("restore:", r);
step = "after"; for (const u of LOOK) await visit(b.context, u); await b.close();
let same = 0; for (const k of Object.keys(got)) { if (!k.startsWith("before ")) continue; const u = k.slice(7), x = got[k], y = got[`after ${u}`] ?? ["(no visit)"]; const lost = x.filter((c) => !y.includes(c)), more = y.filter((c) => !x.includes(c));
  if (!lost.length && !more.length) same++; else console.log(`${u}: lost ${JSON.stringify(lost).slice(0, 700)} new ${JSON.stringify(more).slice(0, 700)}`); }
console.log(`${same} addresses get the same cookies before and after`); { let good = 0; const bad = []; for (const k of Object.keys(order)) { if (!k.startsWith("before ")) continue; const a = order[k], b = order[`after ${k.slice(7)}`] ?? []; if (a.join() === b.join()) good++; else bad.push(`${k.slice(7)}: ${a.join(" ")} | ${b.join(" ")}`); } console.log(`${good} addresses get them in the same order`); for (const x of bad) console.log("  order", x.slice(0, 600)); } for (const s of [H, S, proxy]) s.close(); setTimeout(() => process.exit(0), 500);
