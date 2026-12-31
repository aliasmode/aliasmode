// Mouse and keyboard as a person's hand uses them: for the agent's and MCP tools (the patched Playwright
// library calls the hand that they set on their browser context) and for autofill.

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
    /** How long a button or a single key stays down. */
    hold: () => between(random, 50, 110),
    // Our Firefox adds Shift, key times and the paste of other characters by itself; Chromium does not.
    keys: engine === "chromium" ? (/** @type {string} */ text) => keystrokes(text, random) : undefined,
  };
}
