import { expect, test } from "bun:test";
import { ProfileStore } from "./store.ts";
import { Launcher } from "./launcher.ts";
import { visibleTabs } from "./web/tray-tabs.ts";

test("search across profiles by domain, profile or title retains identical tab identities", () => {
  const tabs = [{ id: "a", title: "Inbox", domain: "example.test" }, { id: "b", title: "Inbox", domain: "example.test" }];
  const groups = ["Personal", "Work"].map(name => ({ name, profileId: name, startedAt: 1, tabs, unavailable: false }));
  expect(visibleTabs(groups, "Work", "").map(row => row.group.name)).toEqual(["Work", "Work"]);
  expect(visibleTabs(groups, "Work", "personal").map(row => row.tab.id)).toEqual(["a", "b"]);
  expect(visibleTabs(groups, undefined, "EXAMPLE")).toHaveLength(4);
  expect(visibleTabs(groups, undefined, "inbox")).toHaveLength(4);
});

test("enumerate Chromium targets, isolate unavailable launches and refuse restarted or closed targets", async () => {
  const store = new ProfileStore(":memory:");
  const active: string[] = [];
  const cdp = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch(req, server) {
    if (server.upgrade(req)) return;
    return Response.json(targets.map(target => ({ ...target, id: target.targetId })));
  }, websocket: { message(socket, raw) {
    const { method, params, id } = JSON.parse(String(raw));
    const result = method === "Target.getTargets" ? { targetInfos: targets } : { windowId: 1 };
    if (method === "Target.activateTarget") active.push(params.targetId);
    socket.send(JSON.stringify({ id, result }));
  } } });
  const targets = ["one", "two"].map(targetId => ({ type: "page", targetId, title: "Inbox", url: "https://example.test/secret" }));
  targets.push({ type: "worker", targetId: "background", title: "", url: "" });
  const port = cdp.port!;
  try {
    for (const [profileId, debugPort] of [["alpha", port], ["offline", 0]] as const) {
      store.recordLaunch({ profileId, debugPort, startedAt: 11, pid: 42, ws: `ws://127.0.0.1:${debugPort}` });
    }
    const launcher = new Launcher({ store, dataRoot: "/unused", binaryPath: "/unused" });
    const groups = await launcher.listTrayTabs();
    expect(groups.find(g => g.profileId === "alpha")?.tabs).toEqual(["one", "two"].map(id => ({ id, title: "Inbox", domain: "example.test" })));
    expect(groups.find(g => g.profileId === "offline")?.unavailable).toBe(true);
    await launcher.bringToFront("alpha", { id: "two", startedAt: 11 });
    await expect(launcher.bringToFront("alpha", { id: "gone", startedAt: 11 })).rejects.toThrow();
    await expect(launcher.bringToFront("alpha", { id: "one", startedAt: 10 })).rejects.toThrow();
    expect(active).toEqual(["two"]);
  } finally { cdp.stop(true); store.close(); }
});
