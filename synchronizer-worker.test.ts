import { expect, test } from "bun:test";
import { SyncPlayer } from "./synchronizer-worker.mjs";

/** A follower profile without a browser: it writes down which keys go down and up, and when. */
function follower(profile: string) {
  const log: { way: string; key: string; at: number; repeat: boolean }[] = [];
  const down = new Set<string>();
  const note = (way: string, key: string) => {
    log.push({ way, key, at: Date.now(), repeat: way === "down" && down.has(key.toLowerCase()) });
    if (way === "down") down.add(key.toLowerCase()); else down.delete(key.toLowerCase());
  };
  const keyboard = {
    down: async (key: string) => note("down", key),
    up: async (key: string) => note("up", key),
    press: async (key: string) => { note("down", key); note("up", key); },
    insertText: async () => {},
  };
  const page = { keyboard, on() {}, off() {}, url: () => "https://example.test/", isClosed: () => false, _connection: { toImpl: () => ({ keyboard: {} }) } };
  const context = {
    browser: () => ({ browserType: () => ({ name: () => "chromium" }) }),
    on() {}, off() {}, pages: () => [page],
    newCDPSession: async () => ({ send: async () => {}, detach: async () => {} }),
  };
  const player = new SyncPlayer(context, () => {}, profile);
  return { player, log, down };
}

const hand = { page: 1, url: "https://example.test/" };
const key = (name: string, code: string, more: object = {}) => ({ ...hand, t: Date.now(), k: "key", key: name, code, vk: 0, loc: 0, mods: 0, repeat: false, ...more });
const up = (code: string) => ({ ...hand, t: Date.now(), k: "keyup", code });
const mods = (value: number) => ({ ...hand, t: Date.now(), k: "mods", mods: value });
const settled = async (player: any) => { while (player.running) await player.running; };

test("a held key repeats and comes up once, also when the profile is behind", async () => {
  const { player, log } = follower("b");
  player.play(key("Backspace", "Backspace"));
  for (let i = 0; i < 3; i++) { await Bun.sleep(40); player.play(key("Backspace", "Backspace", { repeat: true })); }
  await Bun.sleep(40);
  player.play(up("Backspace"));
  await settled(player);
  expect(log.map((item) => `${item.way}${item.repeat ? " repeat" : ""}`)).toEqual(["down", "down repeat", "down repeat", "down repeat", "up"]);
  expect(log.at(-1)!.at - log[0]!.at).toBeGreaterThanOrEqual(100);
});

test("typed text has this profile's own times, not the hand's", async () => {
  const { player, log } = follower("b");
  // The hand, as fast as a script: every event at once.
  player.play(mods(8));
  player.play(key("H", "KeyH", { mods: 8 }));
  player.play(up("KeyH"));
  player.play(mods(0));
  for (const letter of "ello") { player.play(key(letter, `Key${letter.toUpperCase()}`)); player.play(up(`Key${letter.toUpperCase()}`)); }
  await settled(player);
  const downs = log.filter((item) => item.way === "down");
  expect(downs.map((item) => item.key).join(" ")).toBe("Shift H e l l o");
  expect(downs[1]!.at - downs[0]!.at).toBeGreaterThanOrEqual(20);
  for (let i = 2; i < downs.length; i++) expect(downs[i]!.at - downs[i - 1]!.at).toBeGreaterThanOrEqual(30);
  expect(log.filter((item) => item.way === "up")).toHaveLength(6);
});

test("modifiers go down and up with the hand, and nothing stays held", async () => {
  const { player, log, down } = follower("c");
  player.play(mods(2));
  player.play(key("a", "KeyA", { mods: 2 }));
  player.play(up("KeyA"));
  player.play(mods(0));
  await settled(player);
  expect(log.map((item) => `${item.way} ${item.key}`)).toEqual(["down Control", "down a", "up a", "up Control"]);

  player.play(mods(8));
  player.play(key("ArrowLeft", "ArrowLeft", { mods: 8 }));
  await settled(player);
  expect([...down]).toEqual(["shift", "arrowleft"]);
  player.play({ ...hand, k: "release" });
  await settled(player);
  expect(down.size).toBe(0);

  player.play(key("ArrowDown", "ArrowDown"));
  await settled(player);
  expect(down.size).toBe(1);
  await player.stop();
  expect(down.size).toBe(0);
});
