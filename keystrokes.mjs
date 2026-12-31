// Key times of a person, for autofill and for the synchronizer.

/** @typedef {{ method: "Input.dispatchKeyEvent" | "Input.insertText"; params: Record<string, unknown>; delay: number }} KeyStep */
const SHIFTED = '~!@#$%^&*()_+{}|:"<>?';
const UNSHIFTED = "`1234567890-=[]\\;',./";
/** @type {Record<string, [string, number]>} */
const PUNCTUATION = {
  "`": ["Backquote", 192], "-": ["Minus", 189], "=": ["Equal", 187], "[": ["BracketLeft", 219], "]": ["BracketRight", 221],
  "\\": ["Backslash", 220], ";": ["Semicolon", 186], "'": ["Quote", 222], ",": ["Comma", 188], ".": ["Period", 190],
  "/": ["Slash", 191], " ": ["Space", 32],
};
const SHIFT = { key: "Shift", code: "ShiftLeft", windowsVirtualKeyCode: 16, nativeVirtualKeyCode: 16, location: 1 };
/** @type {(random: () => number, low: number, high: number) => number} */
export const between = (random, low, high) => Math.round(low + random() * (high - low));

/**
 * US-layout key for a character, or undefined when only text insertion can produce it.
 * @param {string} char
 * @returns {{ code: string; keyCode: number; shift: boolean } | undefined}
 */
function usKey(char) {
  const shifted = SHIFTED.indexOf(char);
  const base = shifted >= 0 ? UNSHIFTED.charAt(shifted) : /^[A-Z]$/.test(char) ? char.toLowerCase() : char;
  const shift = base !== char;
  if (/^[a-z]$/.test(base)) return { code: `Key${base.toUpperCase()}`, keyCode: base.toUpperCase().charCodeAt(0), shift };
  if (/^[0-9]$/.test(base)) return { code: `Digit${base}`, keyCode: base.charCodeAt(0), shift };
  const punctuation = PUNCTUATION[base];
  return punctuation && { code: punctuation[0], keyCode: punctuation[1], shift };
}

/**
 * Trusted key presses with human per-key timing. `delay` is the pause after each step.
 * @param {string} text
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
