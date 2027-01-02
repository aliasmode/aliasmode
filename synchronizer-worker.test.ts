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
  const page = { keyboard, mouse: {}, on() {}, off() {}, url: () => "https://example.test/", isClosed: () => false, _connection: { toImpl: () => ({ keyboard: {} }) } };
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

test("a typed key that is held stays down until the repeats come, however late", async () => {
  const { player, log } = follower("b");
  player.play(key("a", "KeyA"));
  // Longer than any pause before writing.
  await Bun.sleep(1_100);
  for (let i = 0; i < 2; i++) { player.play(key("a", "KeyA", { repeat: true })); await Bun.sleep(40); }
  player.play(up("KeyA"));
  await settled(player);
  expect(log.map((item) => `${item.way}${item.repeat ? " repeat" : ""}`)).toEqual(["down", "down repeat", "down repeat", "up"]);
});

test("a key that a Mac lets go under Command without a keyup does not stay held", async () => {
  const { player, log, down } = follower("b");
  player.play(mods(4));
  player.play(key("z", "KeyZ", { mods: 4 }));
  player.play(key("z", "KeyZ", { mods: 4 }));
  player.play(mods(0));
  await settled(player);
  expect(log.map((item) => `${item.way} ${item.key}${item.repeat ? " repeat" : ""}`)).toEqual(["down Meta", "down z", "up z", "down z", "up Meta", "up z"]);
  expect(down.size).toBe(0);
});

test("a hand that trembles on a control does not move this profile's press", async () => {
  const { player } = follower("b");
  const moves: number[] = [];
  Object.assign(player, { find: async () => ({ evaluateInUtility: async () => {} }), point: async (_page: unknown, event: any) => event.at, aim: async (_page: unknown, to: any) => void moves.push(to.x) });
  Object.assign(player.context.pages()[0].mouse, { down: async () => {}, up: async () => {} });
  const at = (k: string, x: number, more: object = {}) => ({ ...hand, t: Date.now(), k, at: { x, y: 10 }, button: 0, count: 1, mods: 0, exact: false, ...more });
  for (const event of [at("down", 50), at("move", 53, { drag: true, exact: true }), at("up", 53)]) { player.play(event); await settled(player); }
  expect(moves).toEqual([50]);
  // Once the hand leaves the press it is a drag, and every point counts, also on the way back.
  for (const event of [at("down", 50), at("move", 70, { drag: true, exact: true }), at("move", 51, { drag: true, exact: true }), at("up", 51)]) { player.play(event); await settled(player); }
  expect(moves).toEqual([50, 50, 70, 51]);
});
