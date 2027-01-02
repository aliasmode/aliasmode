// node outc.mjs <out.json> <chrome> <flags file|-> [names,…]: a visible Chromium behind the proxy of serve.mjs uses every function of acts.js
import { spawn, spawnSync } from "node:child_process"; import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import net from "node:net"; import { chromium } from "playwright-core"; import { connect, walk } from "./serve.mjs";
const [, , out, exe, flags, names] = process.argv; const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), srv = await connect();
const port = await new Promise((r) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); });
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hm-")), given = flags === "-" ? [] : fs.readFileSync(flags, "utf8").split("\n").filter(Boolean);
const child = spawn(exe, [`--user-data-dir=${dir}`, "--no-first-run", "--no-default-browser-check", "--use-mock-keychain", `--remote-debugging-port=${port}`, ...(process.platform === "linux" ? ["--no-sandbox"] : []), ...given, `--proxy-server=http://127.0.0.1:${srv.proxy}`, "about:blank"], { stdio: "ignore" });
const shot = (n) => process.env.SHOT && spawnSync(process.env.SHOT, [out.replace(".json", `-${n}.png`)], { shell: true });
try {
  let b; for (let i = 0; i < 60 && !b; i++) b = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => sleep(500).then(() => null));
  const c = b.contexts()[0]; for (const p of ["geolocation", "notifications", "clipboard-read", "clipboard-write", "background-sync", "microphone"]) await c.grantPermissions([p], { origin: `http://localhost:${srv.page}` }).catch((e) => console.log(p, String(e).slice(0, 90)));
  for (const p of c.pages()) p.on("dialog", (d) => d.dismiss().catch(() => 0));
  await walk(srv, () => c.newPage(), (r) => fs.writeFileSync(out, JSON.stringify({ pid: child.pid, ...r })), names?.split(","), shot);
} catch (e) { console.log(String(e).slice(0, 400)); } finally { child.kill(); await sleep(1500); child.kill("SIGKILL"); }
srv.stop(); process.exit(0);
