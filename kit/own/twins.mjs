// node twins.mjs <app checkout> <firefox program>: of cookies that a site has twice (its own one and one that it set inside another site),
// does a save keep the site's own one: values that are not English, values that both copies have in turn, a failed look
import http from "node:http"; import https from "node:https"; import net from "node:net"; import { mkdtempSync, readFileSync } from "node:fs"; import { createRequire } from "node:module";
const [app, exe] = process.argv.slice(2); const pw = createRequire(`${app}/package.json`)("playwright-core"), worker = await import(`${app}/playwright-worker.mjs`); const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const wire = (t) => Buffer.from(t).toString("latin1"); let own = {}, embedded = {};
const list = (jar, more) => Object.entries(jar).map(([n, v]) => `${wire(n)}=${wire(v)}; Path=/; Secure; SameSite=None; Max-Age=999999${more}`);
const S = https.createServer({ key: readFileSync(new URL("https/key.pem", import.meta.url)), cert: readFileSync(new URL("https/cert.pem", import.meta.url)) }, (q, s) => {
  const set = q.url === "/own" ? list(own, "") : q.url === "/frame" ? list(embedded, "") : []; s.writeHead(200, { "content-type": "text/html; charset=utf-8", ...(set.length ? { "set-cookie": set } : {}) });
  s.end(`<!doctype html><title>x</title>${q.url === "/page" ? `<iframe src="https://ownsiteb.com/frame"></iframe>` : ""}`); });
const port = async (s) => { await new Promise((r) => s.listen(0, "127.0.0.1", r)); return s.address().port; }; const sp = await port(S);
const proxy = http.createServer((q, s) => { s.writeHead(502); s.end(); });
proxy.on("connect", (q, c) => { c.on("error", () => {}); if (!/^ownsite[ab]\.com:443$/.test(q.url)) { c.write("HTTP/1.1 502 Bad Gateway\r\n\r\n"); return c.end(); }
  const o = net.connect(sp, "127.0.0.1", () => { c.write("HTTP/1.1 200 OK\r\n\r\n"); o.pipe(c); c.pipe(o); }); o.on("error", () => c.destroy()); }); const pp = await port(proxy);
const context = await pw.firefox.launchPersistentContext(mkdtempSync(process.env.OWNTMP ?? "/tmp/own-"), { executablePath: exe, headless: false, viewport: null, ignoreHTTPSErrors: true, proxy: { server: `http://127.0.0.1:${pp}` } }); const browser = context.browser();
const visit = async (url) => { const p = await context.newPage(); await p.goto(url, { timeout: 15000 }).catch((x) => console.log("visit failed:", url, String(x.message).split("\n")[0].slice(0, 120))); await sleep(500); await p.close(); };
const storageCache = new Map(), native = { nativeStorage: true, originReadTimeoutMs: 8000, storageCache }; let wrong = 0, looks = 0;
const save = async (label, options = native) => { const t = performance.now(); const { cookies } = JSON.parse(await worker.captureSession(browser, {}, options)); const ms = Math.round(performance.now() - t); const line = [];
  for (const [n, want] of Object.entries(own)) { const have = cookies.filter((c) => c.name === wire(n)).map((c) => c.value); const ok = have.length > 0 && have.every((v) => v === want); if (!ok) wrong++; line.push(`${n}: ${ok ? "right" : `WRONG ${JSON.stringify(have)}`}`); }
  console.log(`${label} (${ms} ms): ${line.join(", ")}`); };
own = { plain: "own", uni: "grüße 你", "名": "own", flag: "true" }; embedded = { plain: "embedded", uni: "你好", "名": "embedded", flag: "false" };
await visit("https://ownsiteb.com/own"); await visit("https://ownsitea.com/page"); const all = await context.cookies(); console.log("in the browser:", all.map((c) => `${c.name}=${c.value}`).join(" | "));
if (all.length !== 8) console.log("NOT 8 cookies, the test proves nothing");
await save("first save"); await save("again"); embedded = { plain: "embedded 2", flag: "true" }; await visit("https://ownsitea.com/page"); await save("both flags true"); own.flag = "false"; await visit("https://ownsiteb.com/own"); await save("own flag false");
own = { ...own, late: "1" }; embedded = { late: "2" }; await visit("https://ownsiteb.com/own"); await visit("https://ownsitea.com/page"); const newPage = context.newPage; context.newPage = async () => { looks++; throw new Error("no page now"); };
const { cookies } = JSON.parse(await worker.captureSession(browser, {}, native)); console.log("a save without a look keeps both:", cookies.filter((c) => c.name === "late").map((c) => c.value).join(" ")); context.newPage = newPage; await save("save after a failed look");
console.log(`${wrong} wrong`); await context.close().catch(() => {}); S.close(); proxy.close(); setTimeout(() => process.exit(0), 300);
