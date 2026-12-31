// Mouse and keyboard as a person's hand uses them: for the agent's and MCP tools (the patched Playwright
// library calls the hand that they set on their browser context), for autofill and for the synchronizer.

/** @typedef {{ method: "Input.dispatchKeyEvent" | "Input.insertText", params: Record<string, unknown>, delay: number }} KeyStep */

const SHIFTED = '~!@#$%^&*()_+{}|:"<>?';
const UNSHIFTED = "`1234567890-=[]\\;',./";
/** @type {Record<string, [string, number]>} */
const PUNCTUATION = {
  "`": ["Backquote", 192], "-": ["Minus", 189], "=": ["Equal", 187], "[": ["BracketLeft", 219], "]": ["BracketRight", 221],
  "\\": ["Backslash", 220], ";": ["Semicolon", 186], "'": ["Quote", 222], ",": ["Comma", 188], ".": ["Period", 190],
  "/": ["Slash", 191], " ": ["Space", 32],
};
const SHIFT = { key: "Shift", code: "ShiftLeft", windowsVirtualKeyCode: 16, nativeVirtualKeyCode: 16, location: 1 };
export const between = (/** @type {() => number} */ random, /** @type {number} */ low, /** @type {number} */ high) =>
  Math.round(low + random() * (high - low));

/** US-layout key for a character, or undefined when only text insertion can produce it. */
function usKey(/** @type {string} */ char) {
  const shifted = SHIFTED.indexOf(char);
  const base = shifted >= 0 ? UNSHIFTED[shifted] : /^[A-Z]$/.test(char) ? char.toLowerCase() : char;
  const shift = base !== char;
  if (/^[a-z]$/.test(base)) return { code: `Key${base.toUpperCase()}`, keyCode: base.toUpperCase().charCodeAt(0), shift };
  if (/^[0-9]$/.test(base)) return { code: `Digit${base}`, keyCode: base.charCodeAt(0), shift };
  const punctuation = PUNCTUATION[base];
  return punctuation && { code: punctuation[0], keyCode: punctuation[1], shift };
}

/**
 * Trusted key presses with human per-key timing. `delay` is the pause after each step.
 * @param {string} text
 * @param {() => number} [random]
 * @returns {KeyStep[]}
 */
export function keystrokes(text, random = Math.random) {
  /** @type {KeyStep[]} */
  const steps = [];
  for (const char of text) {
    const key = usKey(char);
    if (!key) {
      steps.push({ method: "Input.insertText", params: { text: char }, delay: between(random, 90, 220) });
      continue;
    }
    const modifiers = key.shift ? 8 : 0;
    const press = { key: char, code: key.code, windowsVirtualKeyCode: key.keyCode, nativeVirtualKeyCode: key.keyCode, modifiers };
    const event = "Input.dispatchKeyEvent";
    if (key.shift) steps.push({ method: event, params: { type: "rawKeyDown", ...SHIFT, modifiers }, delay: between(random, 30, 90) });
    steps.push({ method: event, params: { type: "keyDown", ...press, text: char }, delay: between(random, 45, 110) });
    steps.push({ method: event, params: { type: "keyUp", ...press }, delay: key.shift ? between(random, 20, 60) : between(random, 70, 190) });
    if (key.shift) steps.push({ method: event, params: { type: "keyUp", ...SHIFT, modifiers: 0 }, delay: between(random, 70, 170) });
  }
  return steps;
}

/**
 * How the agent's tools use mouse and keyboard. Set as `aliasmodeHand` on the server side of the browser context
 * that the tools drive; the patched Playwright library reads it.
 * @param {"chromium" | "firefox"} engine
 * @param {() => number} [random]
 */
export function createHand(engine, random = Math.random) {
  return {
    /** The most time that typing one text takes, in milliseconds. */
    typingTime: 2e4,
    /**
     * A point near the middle of an element's box, never the middle itself. A small box still gets its hit.
     * @param {{ x: number, y: number }[]} quad the box's corners, clockwise from the top left
     */
    point([topLeft, topRight, bottomRight, bottomLeft]) {
      const share = () => 0.5 + (random() < 0.5 ? -1 : 1) * (0.08 + random() * 0.17);
      const across = share(), down = share();
      const mix = (/** @type {{ x: number, y: number }} */ a, /** @type {{ x: number, y: number }} */ b, /** @type {number} */ part) =>
        ({ x: a.x + (b.x - a.x) * part, y: a.y + (b.y - a.y) * part });
      const spot = mix(mix(topLeft, topRight, across), mix(bottomLeft, bottomRight, across), down);
      return { x: Math.round(spot.x), y: Math.round(spot.y) };
    },
    /**
     * The way of the pointer on a slightly bent line: the places before the target with the time of each, and the
     * time at which the target is reached, both in milliseconds from the start.
     * @param {{ x: number, y: number }} from
     * @param {{ x: number, y: number }} to
     */
    path(from, to) {
      const dx = to.x - from.x, dy = to.y - from.y;
      const distance = Math.hypot(dx, dy);
      if (distance < 2) return { points: [], duration: 0 };
      const duration = Math.min(250, between(random, 80, 140) + distance * 0.15);
      const count = Math.max(4, Math.round(duration / 16));
      const bend = Math.min(distance * (0.05 + random() * 0.1), 60) * (random() < 0.5 ? -1 : 1);
      const middle = { x: (from.x + to.x) / 2 - (dy / distance) * bend, y: (from.y + to.y) / 2 + (dx / distance) * bend };
      const points = [];
      for (let i = 1; i < count; i++) {
        const time = i / count;
        const part = time * time * (3 - 2 * time);
        const curve = (/** @type {"x" | "y"} */ axis) =>
          Math.max(0, Math.round((1 - part) ** 2 * from[axis] + 2 * (1 - part) * part * middle[axis] + part ** 2 * to[axis]));
        points.push({ x: curve("x"), y: curve("y"), at: duration * time });
      }
      return { points, duration };
    },
    /** How long a button or a single key stays down. */
    hold: () => between(random, 50, 110),
    // Our Firefox adds Shift, key times and the paste of other characters by itself; Chromium does not.
    keys: engine === "chromium" ? (/** @type {string} */ text) => keystrokes(text, random) : undefined,
  };
}
