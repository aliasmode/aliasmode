import { expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AGENT_PROTOCOL,
  AgentRuntimeClient,
  RUNTIME_PROTOCOL,
  defaultRuntimeDescriptorPath,
  discoverRuntime,
  validateRuntimeDescriptor,
} from "./runtime-client.mjs";

function descriptor() {
  return {
    protocol: RUNTIME_PROTOCOL,
    appVersion: "0.1.0-beta.32",
    generation: "a".repeat(64),
    nonce: "b".repeat(64),
    port: 50400,
    desktopPid: 11,
    desktopStartedAt: "123456",
    sidecarPid: 12,
    readiness: "local",
    createdAt: 1_700_000_000,
  };
}

test("runtime descriptor validation binds protocol, version, process, and nonce", () => {
  expect(validateRuntimeDescriptor(descriptor())).toEqual(descriptor());
  expect(() => validateRuntimeDescriptor({ ...descriptor(), appVersion: "other" }))
    .toThrow("did not match");
  expect(() => validateRuntimeDescriptor({ ...descriptor(), nonce: "public" }))
    .toThrow("did not match");
  expect(() => validateRuntimeDescriptor({ ...descriptor(), readiness: "starting" }))
    .toThrow("did not match");
  expect(() => validateRuntimeDescriptor({ ...descriptor(), desktopStartedAt: "" }))
    .toThrow("did not match");
});

test("invalid agent responses terminate their WebSocket", () => {
  class FakeSocket extends EventEmitter {
    readyState = 1;
    terminated = 0;
    terminate() { this.terminated++; this.readyState = 3; }
    close() { this.readyState = 2; }
    send() {}
  }
  const socket = new FakeSocket();
  const client = new AgentRuntimeClient(socket as any);
  socket.emit("message", Buffer.from("not-json"));
  expect(socket.terminated).toBe(1);
  client.close();
  expect(socket.readyState).toBe(3);
});

test.skipIf(process.platform === "win32")("a busy AliasMode is asked again after a second one ended because the first already runs", async () => {
  const root = mkdtempSync(join(tmpdir(), "aliasmode-runtime-client-"));
  let looks = 0;
  const server = Bun.serve({
    port: 0,
    fetch(request, server) {
      if (server.upgrade(request, { headers: { "Sec-WebSocket-Protocol": AGENT_PROTOCOL } })) return;
      return ++looks < 4 ? new Response(null, { status: 503 }) : Response.json({ ok: true, version: "0.1.0-beta.32", instance: "a".repeat(64) });
    },
    websocket: { message() {} },
  });
  try {
    const descriptorPath = join(root, "agent-runtime.json");
    writeFileSync(descriptorPath, JSON.stringify({ ...descriptor(), port: server.port, desktopPid: process.pid, sidecarPid: process.pid }));
    const { client } = await discoverRuntime({ descriptorPath, desktopExecutable: "/usr/bin/true", version: "0.1.0-beta.32", waitMs: 10_000 });
    client.close();
    expect(looks).toBe(4);
  } finally {
    await server.stop(true);
    rmSync(root, { recursive: true, force: true });
  }
});

test.skipIf(process.platform === "win32")("AliasMode is started again when the running one was just closing", async () => {
  const root = mkdtempSync(join(tmpdir(), "aliasmode-runtime-client-"));
  const server = Bun.serve({
    port: 0,
    fetch(request, server) {
      if (server.upgrade(request, { headers: { "Sec-WebSocket-Protocol": AGENT_PROTOCOL } })) return;
      return Response.json({ ok: true, version: "0.1.0-beta.32", instance: "a".repeat(64) });
    },
    websocket: { message() {} },
  });
  try {
    const descriptorPath = join(root, "agent-runtime.json");
    const desktopExecutable = join(root, "desktop");
    writeFileSync(join(root, "ready.json"), JSON.stringify({ ...descriptor(), port: server.port, desktopPid: process.pid, sidecarPid: process.pid }));
    // The first start meets the closing app and ends with code 0; the second one becomes ready.
    writeFileSync(desktopExecutable, `#!/bin/sh\nif mkdir "${root}/met"; then exit 0; fi\ncp "${root}/ready.json" "${descriptorPath}"\n`, { mode: 0o755 });
    const { client } = await discoverRuntime({ descriptorPath, desktopExecutable, version: "0.1.0-beta.32", waitMs: 10_000, relaunchMs: 0 });
    client.close();
  } finally {
    await server.stop(true);
    rmSync(root, { recursive: true, force: true });
  }
});

test("runtime descriptor path uses the Tauri application data directory", () => {
  expect(defaultRuntimeDescriptorPath({ APPDATA: "C:\\Users\\me\\AppData\\Roaming" } as any, "win32"))
    .toBe(join("C:\\Users\\me\\AppData\\Roaming", "com.aliasmode.desktop", "agent-runtime.json"));
  // Linux follows Tauri's data folder: XDG_DATA_HOME when it is absolute, else ~/.local/share.
  // Linux paths use "/" whatever system runs the code.
  expect(defaultRuntimeDescriptorPath({ HOME: "/home/me" } as any, "linux"))
    .toBe("/home/me/.local/share/com.aliasmode.desktop/agent-runtime.json");
  expect(defaultRuntimeDescriptorPath({ HOME: "/home/me", XDG_DATA_HOME: "/data/me" } as any, "linux"))
    .toBe("/data/me/com.aliasmode.desktop/agent-runtime.json");
  expect(defaultRuntimeDescriptorPath({ HOME: "/home/me", XDG_DATA_HOME: "relative" } as any, "linux"))
    .toBe("/home/me/.local/share/com.aliasmode.desktop/agent-runtime.json");
  expect(defaultRuntimeDescriptorPath({
    ALIASMODE_RUNTIME_DESCRIPTOR: "C:\\fixture\\runtime.json",
  } as any)).toBe("C:\\fixture\\runtime.json");
});
