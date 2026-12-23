import { expect, test } from "bun:test";
import { Synchronizer } from "./synchronizer.ts";

const worker = `
  process.stdin.setEncoding("utf8"); let text = "";
  process.stdin.on("data", (part) => { text += part; if (!text.includes("\\n")) return;
    const request = JSON.parse(text); text = "";
    if (request.leader.endpoint === "ws://bad") { console.log(JSON.stringify({ type: "ended", reason: "no profiles left" })); process.exit(0); }
    console.log(JSON.stringify({ type: "gone", id: "gone" }));
    console.log(JSON.stringify({ type: "ready", followers: request.followers.map((item) => item.id).filter((id) => id !== "gone") }));
    console.log(JSON.stringify({ type: "missed", id: "b", missed: 2, action: "down", reason: "not there" }));
  });
  process.stdin.on("end", () => process.exit(0));`;
const make = (open: Record<string, string>) => new Synchronizer({
  launch: (id) => open[id] ? { profileId: id, ws: open[id], pid: 1, debugPort: 1, startedAt: 1 } : null,
  command: ["node", "-e", worker],
});

test("starts with open profiles, reports what was missed, and stops", async () => {
  const sync = make({ a: "ws://a", b: "ws://b", gone: "ws://gone" });
  await sync.start("a", ["a", "b", "gone", "b"]);
  for (let i = 0; i < 50 && !sync.status()?.followers[0]?.missed; i++) await Bun.sleep(10);
  expect(sync.status()).toEqual({ leader: "a", followers: [{ id: "b", missed: 2, reason: "not there" }] });
  await sync.stop();
  expect(sync.status()).toBeNull();
});

test("refuses closed profiles and says why a start failed", async () => {
  await expect(make({ a: "ws://a" }).start("a", ["b"])).rejects.toThrow("Open the main profile");
  await expect(make({ a: "ws://a" }).start("a", ["a"])).rejects.toThrow("Open the main profile");
  const bad = make({ a: "ws://bad", b: "ws://b" });
  await expect(bad.start("a", ["b"])).rejects.toThrow("no profiles left");
  expect(bad.status()).toBeNull();
});
