import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir } from "node:fs/promises";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { Launcher } from "../launcher.ts";
import { createFirefoxProfileConfig } from "../firefox-config.ts";
import { ProfileStore } from "../store.ts";
import type { Profile } from "../types.ts";

// macOS only: a Local Firefox profile stops by itself some seconds after its last window closes
// (Launcher.watchLastWindow), and a reopened profile shows one window again.
const [binaryArg, rootArg, expectedSha256] = process.argv.slice(2);
if (process.platform !== "darwin" || !binaryArg || !rootArg || !/^[a-f0-9]{64}$/.test(expectedSha256 ?? "")) {
  throw new Error("usage (macOS): bun scripts/firefox-last-window-acceptance.ts <aliasmode> <new-directory> <sha256>");
}
const run = promisify(execFile);
const root = resolve(rootArg);
await mkdir(root, { recursive: false });
const hash = createHash("sha256");
for await (const chunk of createReadStream(binaryArg)) hash.update(chunk);
assert.equal(hash.digest("hex"), expectedSha256, "CI passes the approved Firefox executable hash");

const id = "firefoxlastwindow";
const store = new ProfileStore(join(root, "profiles.sqlite"));
const profile: Profile = {
  id, engine: "firefox", firefox: createFirefoxProfileConfig(1440, 900), accId: "last-window", name: "Last window", group: "",
  platform: "", username: "", password: "", email: "", emailPassword: "", twofa: "", proxy: null, extensions: [], tags: [],
  ua: "", timezone: "", screenWidth: 1440, screenHeight: 900, fingerprintSeed: 7, platformOs: "macos", cookies: [], seeded: false,
};
store.upsertProfile(profile);
const server = createServer((request, response) => {
  response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  response.end(`<!doctype html><title>last window</title><main>${request.url}</main>`);
});
await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/tab`;
const started = Date.now();
const log: string[] = [];
const stamp = () => `${((Date.now() - started) / 1000).toFixed(1)}s`;
const launcher = new Launcher({
  store, dataRoot: join(root, "data"), firefoxBinaryPath: binaryArg, expectedFirefoxBinarySha256: expectedSha256,
  headless: false, portRange: { start: 18000, end: 18999 }, windowCheckMs: 1000,
  log: (message) => { log.push(`${stamp()} ${message}`); },
});

async function windowCount(pid: number): Promise<number> {
  const { stdout } = await run("osascript", ["-e", `tell application "System Events"
  set p to every application process whose unix id is ${pid}
  if (count of p) is 0 then return -1
  return count of windows of item 1 of p
end tell`]);
  return Number(stdout.trim());
}

async function closeWindow(pid: number): Promise<void> {
  await run("osascript", ["-e", `tell application "System Events"
  tell (item 1 of (every application process whose unix id is ${pid}))
    set frontmost to true
    delay 0.2
    tell item 1 of (every window)
      perform action "AXPress" of (item 1 of (every button whose subrole is "AXCloseButton"))
    end tell
  end tell
end tell`]);
}

try {
  await launcher.start(id, [url], { autoNavigate: true, restoreLastSession: false, headless: false });
  const launch = store.getLaunch(id)!;
  const pid = launch.pid!;
  const settle = Date.now() + 20_000;
  while (!(await launcher.hasPageTargets(id)) && Date.now() < settle) await Bun.sleep(200);
  console.log(`${stamp()} open: pid ${pid}, windows ${await windowCount(pid)}, page targets ${await launcher.hasPageTargets(id)}`);
  assert.equal(await windowCount(pid), 1, "one window is open");
  // A browser with a window stays up for longer than the checks need.
  await Bun.sleep(6_000);
  assert.ok(store.getLaunch(id), "the browser keeps running while its window is open");

  await closeWindow(pid);
  console.log(`${stamp()} window closed with its red button`);
  const deadline = Date.now() + 30_000;
  while (store.getLaunch(id) && Date.now() < deadline) {
    console.log(`${stamp()} windows ${await windowCount(pid)}, page targets ${await launcher.hasPageTargets(id).catch(() => "error")}`);
    await Bun.sleep(1_000);
  }
  console.log(log.join("\n"));
  assert.equal(store.getLaunch(id), null, "the app stops Firefox after its last window closed");
  assert.ok(log.some((line) => line.includes("last browser window closed")), "the stop came from the last-window watch");
  assert.equal(await windowCount(pid), -1, "the browser process is gone");

  await launcher.start(id, [], { autoNavigate: false, headless: false });
  const reopened = store.getLaunch(id)!;
  assert.equal(await windowCount(reopened.pid!), 1, "a reopened profile shows one window");
  assert.equal(await launcher.stop(id), true);
  console.log("firefox-last-window-acceptance: ok");
} finally {
  await launcher.stop(id).catch(() => {});
  server.close();
  store.close();
}
