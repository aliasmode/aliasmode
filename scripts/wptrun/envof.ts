// bun envof.ts <app> <stand-in program> <os> <out.json>: the environment that the app starts a new Firefox profile with
import { spawn } from "node:child_process"; import { mkdtempSync, mkdirSync, readFileSync, existsSync, writeFileSync } from "node:fs"; import { join } from "node:path"; import { tmpdir } from "node:os"; import { createHash } from "node:crypto";
const [app, exe, os, out] = process.argv.slice(2), sleep = (ms: number) => new Promise((r) => setTimeout(r, ms)), PORT = 50487;
const root = mkdtempSync(join(tmpdir(), "envof-")), data = join(root, "data"), dump = join(root, "dump.json"); mkdirSync(join(data, "runtimes", "firefox-fonts"), { recursive: true });
const log: string[] = [], srv = spawn("bun", ["cli.ts", "serve", "--port", String(PORT)], { cwd: app, env: { ...process.env, HOME: root, USERPROFILE: root, ALIASMODE_DATA_DIR: data, ALIASMODE_HOST_SCREEN: "1920x1080", ALIASMODE_FIREFOX_BINARY_PATH: exe, ALIASMODE_FIREFOX_BINARY_SHA256: createHash("sha256").update(readFileSync(exe!)).digest("hex"), DUMP_TO: dump } });
srv.stdout.on("data", (d) => log.push(String(d))); srv.stderr.on("data", (d) => log.push(String(d)));
const api = async (m: string, p: string, b?: any) => (await fetch(`http://127.0.0.1:${PORT}${p}`, { method: m, headers: b ? { "content-type": "application/json" } : {}, body: b ? JSON.stringify(b) : undefined })).json() as any;
for (let i = 0; i < 80; i++) { if ((await api("GET", "/api/v1/status").catch(() => null))?.code === 0) break; await sleep(500); }
const made = await api("POST", "/ui/api/profiles", { engine: "firefox", name: "x", platformOs: os }); console.log("profile", made.id ?? JSON.stringify(made).slice(0, 300));
const start = api("GET", `/api/v1/browser/start?user_id=${made.id}`).catch((e) => ({ msg: String(e) })); for (let i = 0; i < 120 && !existsSync(dump); i++) await sleep(500);
if (existsSync(dump)) { await sleep(300); const d = JSON.parse(readFileSync(dump, "utf8")); writeFileSync(out!, JSON.stringify(d.env)); console.log("keys", Object.keys(d.env).join(" "), "args", d.args.join(" ")); } else console.log("no dump", JSON.stringify(await Promise.race([start, sleep(1000)])).slice(0, 400), log.join("").slice(-2500));
srv.kill("SIGKILL"); process.exit(0);
