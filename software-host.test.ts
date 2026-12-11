import { afterEach, expect, test } from "bun:test";
import { isSoftwareRenderer, probeArgs, resetSoftwareRenderingForTest, softwareRendering } from "./software-host.ts";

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
  expect(probeArgs("firefox", "/x/aliasmode", "/tmp/p", "http://127.0.0.1:1/", "windows"))
    .toEqual(["/x/aliasmode", "-headless", "-no-remote", "-profile", "/tmp/p", "http://127.0.0.1:1/"]);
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
