/**
 * Whether this computer draws pages in software: a server or virtual machine with no GPU, most remote
 * desktop sessions, a GPU whose driver the browser blocks. Read from what the engine itself renders
 * with, in one headless launch per engine and app run: a device list cannot tell a blocked driver or
 * a remote session from a working GPU. Such a computer shows the true software renderer, as stock does.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { windowsSystemTool } from "./browser-install.ts";
import { WINDOWS_AUTOFILL_CHECKS } from "./chromium-features.ts";
import { switchOff } from "./fingerprint.ts";

/** Mesa's llvmpipe, softpipe and lavapipe, Google's SwiftShader, Windows' Basic Render Driver (WARP). */
const SOFTWARE_RENDERER = /llvmpipe|softpipe|lavapipe|swiftshader|basic render driver|software rasterizer|swrast/i;

/** True for a WebGL renderer string that names a software renderer. */
export function isSoftwareRenderer(renderer: string): boolean {
  return SOFTWARE_RENDERER.test(renderer);
}

/** A page that posts the WebGL renderer it reads, or null when it gets no WebGL. */
const PROBE_PAGE = `<!doctype html><meta charset="utf-8"><script>
let renderer = null;
try {
  const gl = document.createElement("canvas").getContext("webgl");
  if (gl) {
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    renderer = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  }
} catch {}
fetch("/renderer", { method: "POST", body: JSON.stringify({ renderer }) });
</script>`;

export type EngineKind = "chromium" | "firefox";

/**
 * Headless Chromium on Linux draws in software, also on a computer with a GPU, unless it is told how to draw.
 * With this it draws as its windows do: OpenGL on an X11 display, and through EGL in a Wayland session, where
 * a window of Chrome is one of Wayland, and where there is no display.
 */
export function headlessDrawingArgs(hostOs: string, env: NodeJS.ProcessEnv = process.env): string[] {
  const x11 = env.DISPLAY && !(env.WAYLAND_DISPLAY && env.XDG_SESSION_TYPE === "wayland");
  return hostOs === "linux" ? [`--use-angle=${x11 ? "gl" : "gl-egl"}`] : [];
}

/**
 * The environment for the same launches. Without a window Chromium cannot draw through the Wayland desktop
 * that this variable names: it then draws in software, and every computer with Wayland read as one without a GPU.
 */
export const HEADLESS_DRAWING_ENV = { WAYLAND_DISPLAY: "" };

/** The argv of a headless launch that opens `url` with a throwaway profile. */
export function probeArgs(kind: EngineKind, executable: string, profileDir: string, url: string, hostOs: string, extraArgs: string[] = []): string[] {
  if (kind === "chromium") {
    if (hostOs === "windows") {
      // Chromium only honors the last --disable-features, so merge the caller's list into ours.
      const prefix = "--disable-features=";
      const features: string[] = [...WINDOWS_AUTOFILL_CHECKS];
      for (const arg of extraArgs) if (arg.startsWith(prefix)) features.push(arg.slice(prefix.length));
      extraArgs = [`${prefix}${features.join(",")}`, ...extraArgs.filter((arg) => !arg.startsWith(prefix))];
    }
    // The host's own GPU, not a composed one, on a persona of this computer's OS.
    return [executable, "--headless=new", `--user-data-dir=${profileDir}`, "--no-first-run", "--no-default-browser-check",
      "--disable-background-networking", "--disable-component-update", "--disable-sync",
      "--fingerprint-gpu-host", `--fingerprint-platform=${hostOs}`, ...headlessDrawingArgs(hostOs), ...extraArgs, url];
  }
  return [executable, "-headless", "-no-remote", "-profile", profileDir, url];
}

const FIREFOX_PROBE_PREFS = {
  "browser.shell.checkDefaultBrowser": false, "browser.aboutwelcome.enabled": false, "app.update.disabledForTesting": true,
  "datareporting.policy.dataSubmissionEnabled": false, "toolkit.telemetry.reportingpolicy.firstRun": false,
  "browser.startup.homepage_override.mstone": "ignore", "trailhead.firstrun.didSeeAboutWelcome": true,
};

/**
 * Kills the probe browser and its children. On Windows taskkill starts by its full System32 path (some
 * computers have no System32 on PATH), and a failed start is ignored: an unhandled spawn error ends the app.
 */
export function stopTree(
  child: Pick<ChildProcess, "pid" | "exitCode" | "signalCode">, platform: NodeJS.Platform = process.platform, start: typeof spawn = spawn,
): void {
  // Windows reuses the pid of an exited process at once: killing that tree could end another program.
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  try {
    if (platform === "win32") {
      start(windowsSystemTool("taskkill.exe"), ["/T", "/F", "/PID", String(child.pid)], { stdio: "ignore", windowsHide: true })
        .once("error", () => {});
    } else process.kill(-child.pid, "SIGKILL");
  } catch {}
}

/**
 * The WebGL renderer one headless launch of the engine reports: a string, null when the page got no
 * WebGL, undefined when the launch gave no answer in time.
 */
export async function probeRenderer(
  kind: EngineKind, executable: string, hostOs: string, extraArgs: string[] = [], timeoutMs = 30_000,
): Promise<string | null | undefined> {
  const profileDir = mkdtempSync(join(tmpdir(), "aliasmode-renderer-"));
  // The engine's own environment, without a profile identity: it shows the host as it is.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^CAMOU_(CONFIG|PREFS)/i.test(key)));
  if (kind === "chromium") Object.assign(env, HEADLESS_DRAWING_ENV);
  if (kind === "firefox") {
    writeFileSync(join(profileDir, "user.js"), Object.entries(FIREFOX_PROBE_PREFS).map(([k, v]) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});\n`).join(""));
  }
  let answer: (value: string | null) => void = () => {};
  const answered = new Promise<string | null>((resolve) => { answer = resolve; });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      if (request.method === "POST") {
        try { answer((await request.json() as { renderer: string | null }).renderer); } catch { answer(null); }
        return new Response(null, { status: 204 });
      }
      return new Response(PROBE_PAGE, { headers: { "content-type": "text/html; charset=utf-8" } });
    },
  });
  let child: ChildProcess | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const [command, ...args] = probeArgs(kind, executable, profileDir, `http://127.0.0.1:${server.port}/`, hostOs, extraArgs);
    child = spawn(command!, args, { env, stdio: "ignore", detached: process.platform !== "win32", windowsHide: true });
    const ended = new Promise<undefined>((resolve) => {
      child!.once("error", () => resolve(undefined));
      child!.once("exit", () => resolve(undefined));
      timer = setTimeout(() => resolve(undefined), timeoutMs);
    });
    return await Promise.race([answered, ended]);
  } finally {
    clearTimeout(timer);
    if (child) stopTree(child);
    server.stop(true);
    // The browser may still hold files for a while after it is killed (Windows answers EBUSY or EPERM).
    // A throw in a timer ends the app, so the removal is asynchronous, retried, and never throws.
    setTimeout(() => { void rm(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 1_000 }).catch(() => {}); }, 2_000).unref?.();
  }
}

const known = new Map<string, boolean>();
const reading = new Map<string, Promise<boolean | undefined>>();

/**
 * Whether this engine draws in software on this computer: one headless launch per engine executable
 * and app run. A page with no WebGL counts as software: stock Firefox on the Basic Render Driver has
 * none, and a profile that claims a GPU there contradicts it. Undefined when the launch gave no answer
 * (nothing changes then) and on the "software-host" internal switch; such a read is not kept, so the
 * next launch reads again.
 */
export function softwareRendering(
  kind: EngineKind, executable: string, hostOs: string,
  probe: (kind: EngineKind, executable: string, hostOs: string) => Promise<string | null | undefined> = probeRenderer,
  env: NodeJS.ProcessEnv = process.env,
): Promise<boolean | undefined> {
  if (switchOff("software-host", env)) return Promise.resolve(undefined);
  const key = `${kind}\0${executable}`;
  if (known.has(key)) return Promise.resolve(known.get(key));
  let pending = reading.get(key);
  if (!pending) {
    pending = probe(kind, executable, hostOs).then(
      (renderer) => {
        if (renderer === undefined) return undefined;
        const software = renderer === null || isSoftwareRenderer(renderer);
        known.set(key, software);
        return software;
      },
      () => undefined,
    ).finally(() => reading.delete(key));
    reading.set(key, pending);
  }
  return pending;
}

/** Tests only: forget every read. */
export function resetSoftwareRenderingForTest(): void {
  known.clear();
  reading.clear();
}
