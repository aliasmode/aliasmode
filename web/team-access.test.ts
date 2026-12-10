import { expect, test } from "bun:test";
import { copyAccessChanges, folderAccessRows, GrantQueue, visibleAccessRows, type GrantChange, type Permission } from "./team-access.tsx";

const folder = (name: string, parentName: string | null = null, archivedAt: number | null = null) =>
  ({ name, parentName, label: name.split("/").pop()!, archivedAt, permission: "edit" as const, extensionDefaults: [] });
const FOLDERS = [
  folder("Acme"), folder("Acme/X", "Acme"), folder("Acme/X/Warm", "Acme/X"), folder("Acme/Telegram", "Acme"),
  folder("Bluepeak"), folder("Bluepeak/LinkedIn", "Bluepeak"), folder("Old", null, 1),
];

test("a folder row shows its own grant and the strongest grant from its parents", () => {
  const rows = folderAccessRows(FOLDERS, [
    { folderName: "Acme", permission: "view" },
    { folderName: "Acme/X", permission: "edit" },
    { folderName: "Bluepeak/LinkedIn", permission: "view" },
  ]);
  const row = (id: string) => rows.find((item) => item.id === id)!;
  // Archived folders are not offered.
  expect(rows.map((item) => item.id)).toEqual(["Acme", "Acme/Telegram", "Acme/X", "Acme/X/Warm", "Bluepeak", "Bluepeak/LinkedIn"]);
  expect(row("Acme")).toMatchObject({ direct: "view", inherited: "", depth: 0, hasChildren: true });
  expect(row("Acme/Telegram")).toMatchObject({ direct: "", inherited: "view", inheritedFrom: "Acme", depth: 1, hasChildren: false });
  expect(row("Acme/X")).toMatchObject({ direct: "edit", inherited: "view", inheritedFrom: "Acme" });
  // Edit on the nearer parent beats view on the farther one.
  expect(row("Acme/X/Warm")).toMatchObject({ direct: "", inherited: "edit", inheritedFrom: "X", depth: 2 });
  expect(row("Bluepeak")).toMatchObject({ direct: "", inherited: "" });
});

test("search keeps the parents of a match, and collapsed parents hide their children only without a filter", () => {
  const rows = folderAccessRows(FOLDERS, [{ folderName: "Bluepeak/LinkedIn", permission: "view" }]);
  const ids = (list: ReturnType<typeof visibleAccessRows>) => list.map((row) => row.id);
  expect(ids(visibleAccessRows(rows, "warm", false, new Set()))).toEqual(["Acme", "Acme/X", "Acme/X/Warm"]);
  expect(ids(visibleAccessRows(rows, "", true, new Set()))).toEqual(["Bluepeak", "Bluepeak/LinkedIn"]);
  expect(ids(visibleAccessRows(rows, "", false, new Set(["Acme"])))).toEqual(["Acme", "Bluepeak", "Bluepeak/LinkedIn"]);
  // A filter looks inside collapsed parents too.
  expect(ids(visibleAccessRows(rows, "telegram", false, new Set(["Acme"])))).toEqual(["Acme", "Acme/Telegram"]);
  expect(visibleAccessRows(rows, "nothing here", false, new Set())).toEqual([]);
});

test("copying access makes the target's folder grants equal to the source's", () => {
  const changes = copyAccessChanges(
    [{ folderName: "Acme", permission: "edit" }, { folderName: "Bluepeak", permission: "view" }],
    [{ folderName: "Acme", permission: "view" }, { folderName: "Bluepeak", permission: "view" }, { folderName: "Acme/X", permission: "edit" }],
  );
  expect(changes).toEqual([{ folderName: "Acme", permission: "edit" }, { folderName: "Acme/X", permission: "" }]);
  expect(copyAccessChanges([{ folderName: "Acme", permission: "view" }], [{ folderName: "Acme", permission: "view" }])).toEqual([]);
});

/** A queue wired to an in-memory "server" whose requests finish only when the test says so. */
function harness() {
  const server = new Map<string, Permission>();
  const sent: string[] = [];
  const errors: unknown[] = [];
  let resyncs = 0, running = 0, peak = 0;
  const gates: Array<{ change: GrantChange; finish: (fail?: Error) => void }> = [];
  const key = (change: GrantChange) => `${change.accountId}:${change.target.kind === "folder" ? change.target.folderName : change.target.profileId}`;
  const queue = new GrantQueue({
    saved: (change) => server.get(key(change)) ?? "",
    send: (change) => new Promise<void>((resolve, reject) => {
      sent.push(`${key(change)}=${change.permission || "none"}`);
      peak = Math.max(peak, ++running);
      gates.push({ change, finish: (fail) => { running -= 1; if (fail) reject(fail); else resolve(); } });
    }),
    onSaved: (change) => { server.set(key(change), change.permission); },
    onError: (error) => { errors.push(error); },
    onChange: () => {},
    resync: async () => { resyncs += 1; },
  });
  const grant = (folderName: string, permission: Permission, accountId = "a1"): GrantChange => ({ accountId, target: { kind: "folder", folderName }, permission });
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
  return { queue, server, sent, errors, gates, grant, tick, resyncs: () => resyncs, peak: () => peak };
}

test("a change equal to what the server holds sends nothing", async () => {
  const h = harness();
  h.queue.apply([h.grant("Acme", "")]);
  await h.queue.whenIdle();
  expect(h.sent).toEqual([]);
  expect(h.queue.wanted.size).toBe(0);
});

test("quick clicks on one control end on the last value, with one request at a time", async () => {
  const h = harness();
  h.queue.apply([h.grant("Acme", "view")]);
  h.queue.apply([h.grant("Acme", "edit")]);
  h.queue.apply([h.grant("Acme", "view")]);
  h.queue.apply([h.grant("Acme", "edit")]);
  await h.tick();
  // Only the first request is out; the three later clicks wait behind it as one value.
  expect(h.sent).toEqual(["a1:Acme=view"]);
  h.gates[0]!.finish();
  await h.tick();
  expect(h.sent).toEqual(["a1:Acme=view", "a1:Acme=edit"]);
  h.gates[1]!.finish();
  await h.queue.whenIdle();
  expect(h.server.get("a1:Acme")).toBe("edit");
  expect(h.queue.wanted.size).toBe(0);
  expect(h.peak()).toBe(1);
});

test("a click that arrives while a request is on its way is sent after it", async () => {
  const h = harness();
  h.queue.apply([h.grant("Acme", "view")]);
  await h.tick();
  h.queue.apply([h.grant("Acme", "")]);
  expect(h.queue.wanted.get("f|a1|Acme")?.permission).toBe("");
  h.gates[0]!.finish();
  await h.tick();
  expect(h.sent).toEqual(["a1:Acme=view", "a1:Acme=none"]);
  h.gates[1]!.finish();
  await h.queue.whenIdle();
  expect(h.server.get("a1:Acme")).toBe("");
});

test("a bulk change runs at most four requests at once and saves every folder", async () => {
  const h = harness();
  const names = Array.from({ length: 11 }, (_, index) => `F${index}`);
  h.queue.apply(names.map((name) => h.grant(name, "view")));
  const idle = h.queue.whenIdle();
  for (let finished = 0; finished < names.length;) {
    await h.tick();
    expect(h.gates.length - finished).toBeLessThanOrEqual(4);
    while (finished < h.gates.length) h.gates[finished++]!.finish();
  }
  await idle;
  expect(h.peak()).toBe(4);
  expect(names.every((name) => h.server.get(`a1:${name}`) === "view")).toBe(true);
  expect(h.resyncs()).toBe(0);
});

test("a failed save drops the wanted value, reports it and reads the server again once the queue is empty", async () => {
  const h = harness();
  h.queue.apply([h.grant("Acme", "edit"), h.grant("Bluepeak", "view")]);
  await h.tick();
  h.gates.find((gate) => gate.change.target.kind === "folder" && gate.change.target.folderName === "Acme")!.finish(new Error("The folder is not active."));
  await h.tick();
  expect(h.errors).toHaveLength(1);
  expect(h.queue.wanted.has("f|a1|Acme")).toBe(false);
  // The other request is still on its way, so the resync waits for it.
  expect(h.resyncs()).toBe(0);
  h.gates.find((gate) => gate.change.target.kind === "folder" && gate.change.target.folderName === "Bluepeak")!.finish();
  await h.queue.whenIdle();
  expect(h.resyncs()).toBe(1);
  expect(h.server.get("a1:Bluepeak")).toBe("view");
  expect(h.server.has("a1:Acme")).toBe(false);
});

test("a click made while a failing request is on its way is still sent", async () => {
  const h = harness();
  h.queue.apply([h.grant("Acme", "edit")]);
  await h.tick();
  h.queue.apply([h.grant("Acme", "view")]);
  h.gates[0]!.finish(new Error("The connection dropped."));
  await h.tick();
  expect(h.errors).toHaveLength(1);
  expect(h.sent).toEqual(["a1:Acme=edit", "a1:Acme=view"]);
  h.gates[1]!.finish();
  await h.queue.whenIdle();
  expect(h.server.get("a1:Acme")).toBe("view");
  expect(h.queue.wanted.size).toBe(0);
  expect(h.resyncs()).toBe(1);
});
