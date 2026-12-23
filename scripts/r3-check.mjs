import { firefox } from "playwright-core";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { createServer } from "node:http";
import { join } from "node:path";
const [exe, out] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const server = createServer((_q, r) => { r.writeHead(200, { "content-type": "text/html" }); r.end("<title>r3</title><h1>r3"); });
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const url = `http://127.0.0.1:${server.address().port}/`;
let bad = 0;
for (const badge of ["7", "128"]) {
  const config = { "aliasmode:windowLabel": `Shop #${badge}`, "aliasmode:windowBadge": badge, "mediaDevices:enabled": true,
    "mediaDevices:micros": 1, "mediaDevices:webcams": 1, "mediaDevices:speakers": 1,
    "mediaDevices:microphoneLabels": ["MacBook Pro Microphone"], "mediaDevices:webcamLabels": ["FaceTime HD Camera"], "mediaDevices:speakerLabels": ["MacBook Pro Speakers"],
    "mediaDevices:microphoneGroups": ["a"], "mediaDevices:webcamGroups": ["b"], "mediaDevices:speakerGroups": ["a"] };
  const context = await firefox.launchPersistentContext(mkdtempSync(join(tmpdir(), "r3-")), { executablePath: exe, headless: false, viewport: null, timeout: 120000,
    env: { ...process.env, CAMOU_CONFIG_1: JSON.stringify(config) }, firefoxUserPrefs: { "media.navigator.permission.disabled": true } });
  const page = context.pages()[0] ?? await context.newPage();
  await page.goto(url); await wait(4000);
  execFileSync("screencapture", ["-x", join(out, `dock-${badge}.png`)]);
  for (const constraint of [{ audio: true }, { video: true }]) {
    const result = await page.evaluate(async (c) => {
      try {
        const stream = await Promise.race([navigator.mediaDevices.getUserMedia(c), new Promise((_, f) => setTimeout(() => f(new Error("no answer in 15 s")), 15000))]);
        const track = stream.getTracks()[0], value = [track.label, track.readyState];
        track.stop(); return value;
      } catch (e) { return [e.name, e.message]; }
    }, constraint);
    console.log(badge, JSON.stringify(constraint), JSON.stringify(result));
  }
  const impl = context._connection.toImpl(context)._browser, session = impl.session ?? impl._session;
  const frames = () => page.evaluate(() => new Promise((r) => { let n = 0, on = true; const f = () => { n++; if (on) requestAnimationFrame(f); }; requestAnimationFrame(f); setTimeout(() => { on = false; r([document.visibilityState, n]); }, 2000); }));
  const mini = (v) => execFileSync("osascript", ["-e", `tell application "System Events" to tell (first process whose unix id is ${pid}) to set value of attribute "AXMinimized" of window 1 to ${v}`]);
  const pid = execFileSync("pgrep", ["-f", `${exe}.*-profile|${exe} `]).toString().trim().split("\n")[0];
  try {
    console.log(badge, "before", JSON.stringify(await frames()));
    mini(true); await wait(2500); console.log(badge, "minimized", JSON.stringify(await frames()));
    await session.send("Browser.setKeepActive", { enabled: true }); await wait(1500);
    const kept = await frames(); console.log(badge, "minimized, keep active", JSON.stringify(kept));
    if (kept[0] !== "visible" || kept[1] < 20) { bad++; console.log("FAIL keep active"); }
  } catch (e) { bad++; console.log("FAIL", String(e.message).slice(0, 400)); }
  await context.close();
}
server.close();
process.exit(bad ? 1 : 0);
