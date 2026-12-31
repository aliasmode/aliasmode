import { afterEach, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { headlessDrawingArgs, isSoftwareRenderer, probeArgs, probeRenderer, resetSoftwareRenderingForTest, softwareRendering, stopTree } from "./software-host.ts";

afterEach(() => resetSoftwareRenderingForTest());

test("software renderers are told apart from GPUs by the WebGL renderer string", () => {
  for (const renderer of [
    "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)",
    "llvmpipe, or similar",
    "llvmpipe (LLVM 19.1.1, 256 bits)",
    "ANGLE (Microsoft, Microsoft Basic Render Driver (0x0000008C) Direct3D11 vs_5_0 ps_5_0, D3D11)",
    "ANGLE (Mesa, lavapipe (LLVM 17.0.6), lavapipe)",
  ]) expect(isSoftwareRenderer(renderer)).toBe(true);
  for (const renderer of [
    "ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Ti (0x00002782) Direct3D11 vs_5_0 ps_5_0, D3D11)",
    "GeForce GTX 980, or similar",
    "Apple M1, or similar",
    "ANGLE (Intel, Mesa Intel(R) UHD Graphics 620 (KBL GT2), OpenGL 4.6)",
  ]) expect(isSoftwareRenderer(renderer)).toBe(false);
});

test("the probe launch is headless and shows the host's own GPU for this computer's OS", () => {
  const chromium = probeArgs("chromium", "/x/chrome", "/tmp/p", "http://127.0.0.1:1/", "linux", ["--no-sandbox"]);
  expect(chromium[0]).toBe("/x/chrome");
  expect(chromium).toContain("--headless=new");
  expect(chromium).toContain("--fingerprint-gpu-host");
  expect(chromium).toContain("--fingerprint-platform=linux");
  expect(chromium).toContain("--no-sandbox");
  expect(chromium.at(-1)).toBe("http://127.0.0.1:1/");
  // Without it headless Chromium on Linux draws in software on every computer, and one with a GPU reads as one without.
  expect(chromium).toContain(headlessDrawingArgs("linux")[0]!);
  expect(headlessDrawingArgs("linux", { DISPLAY: ":0" })).toEqual(["--use-angle=gl"]);
  expect(headlessDrawingArgs("linux", {})).toEqual(["--use-angle=gl-egl"]);
  // GNOME and KDE name both displays. Chrome's windows are there on the one of the session.
  const both = { DISPLAY: ":0", WAYLAND_DISPLAY: "wayland-0" };
  expect(headlessDrawingArgs("linux", { ...both, XDG_SESSION_TYPE: "wayland" })).toEqual(["--use-angle=gl-egl"]);
  expect(headlessDrawingArgs("linux", { ...both, XDG_SESSION_TYPE: "x11" })).toEqual(["--use-angle=gl"]);
  expect(probeArgs("chromium", "/x/chrome", "/tmp/p", "http://127.0.0.1:1/", "windows").join(" ")).not.toContain("--use-angle");
  expect(probeArgs("firefox", "/x/aliasmode", "/tmp/p", "http://127.0.0.1:1/", "windows"))
    .toEqual(["/x/aliasmode", "-headless", "-no-remote", "-profile", "/tmp/p", "http://127.0.0.1:1/"]);
});

test.skipIf(process.platform === "win32")("the Chromium probe knows of no Wayland desktop: it would draw in software there", async () => {
  const dir = mkdtempSync(join(tmpdir(), "aliasmode-probe-test-"));
  const engine = join(dir, "engine");
  // Answers with the desktop that it is given. The last argument is the page's address.
  writeFileSync(engine, `#!/bin/sh
for url; do :; done
curl -s -d "{\\"renderer\\":\\"desktop=$WAYLAND_DISPLAY\\"}" "$url"renderer
sleep 5
`, { mode: 0o755 });
  const before = process.env.WAYLAND_DISPLAY;
  process.env.WAYLAND_DISPLAY = "wayland-0";
  try {
    expect(await probeRenderer("chromium", engine, "linux")).toBe("desktop=");
  } finally {
    if (before === undefined) delete process.env.WAYLAND_DISPLAY; else process.env.WAYLAND_DISPLAY = before;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("only Windows Chromium probes disable the Autofill checks that cause failed logons (#351)", () => {
  const probe = (os: string, extra?: string[]) => probeArgs("chromium", "chrome", "profile", "url", os, extra);
  const disabled = (args: string[]) => args.filter((arg) => arg.startsWith("--disable-features="));
  const guard = "--disable-features=AutofillAiWalletPrivatePasses,AutofillAmbientAutofill";
  expect(disabled(probe("windows"))).toEqual([guard]);
  const extra = ["--no-sandbox", "--disable-features=Foo,Bar"];
  const windows = probe("windows", extra);
  expect(disabled(windows)).toEqual([`${guard},Foo,Bar`]);
  expect(windows).toContain("--no-sandbox");
  for (const os of ["linux", "macos"]) expect(probe(os, extra).slice(-3)).toEqual([...extra, "url"]);
});

test("one probe per engine executable and run; an unanswered probe is read again", async () => {
  const answers: Array<string | null | undefined> = ["llvmpipe, or similar", undefined, "Apple M1, or similar", null];
  const calls: string[] = [];
  const probe = async (kind: string, executable: string) => { calls.push(`${kind}:${executable}`); return answers.shift(); };
  expect(await softwareRendering("firefox", "/a", "linux", probe)).toBe(true);
  expect(await softwareRendering("firefox", "/a", "linux", probe)).toBe(true);
  expect(calls).toEqual(["firefox:/a"]);
  expect(await softwareRendering("chromium", "/c", "linux", probe)).toBeUndefined();
  expect(await softwareRendering("chromium", "/c", "linux", probe)).toBe(false);
  expect(await softwareRendering("chromium", "/c", "linux", probe)).toBe(false);
  expect(calls).toEqual(["firefox:/a", "chromium:/c", "chromium:/c"]);
  // No WebGL at all: stock shows none there either.
  expect(await softwareRendering("firefox", "/b", "windows", probe)).toBe(true);
});

test("the software-host switch turns the read off", async () => {
  let called = false;
  const probe = async () => { called = true; return "llvmpipe, or similar"; };
  expect(await softwareRendering("firefox", "/a", "linux", probe, { ALIASMODE_SWITCHES_OFF: "software-host" })).toBeUndefined();
  expect(called).toBe(false);
});

test("Windows stops the probe with taskkill from System32, and a failed start does not end the app", async () => {
  const started: string[] = [];
  const fakeSpawn = ((command: string, args: string[]) => {
    started.push([command, ...args].join(" "));
    const child = new EventEmitter();
    // Like a computer without the tool: the start fails after spawn returns.
    queueMicrotask(() => child.emit("error", Object.assign(new Error("spawn ENOENT"), { code: "ENOENT" })));
    return child;
  }) as unknown as Parameters<typeof stopTree>[2];
  stopTree({ pid: 4242, exitCode: null, signalCode: null }, "win32", fakeSpawn);
  // A probe browser that already exited is not killed: its pid may belong to another program now.
  stopTree({ pid: 4243, exitCode: 0, signalCode: null }, "win32", fakeSpawn);
  await new Promise((resolve) => setTimeout(resolve, 10));
  expect(started).toEqual([`${process.env.SystemRoot || "C:\\Windows"}\\System32\\taskkill.exe /T /F /PID 4242`]);
});

