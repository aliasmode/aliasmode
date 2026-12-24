// Real mouse and keyboard on a Mac for the synchronizer test: one JSON command per line on stdin, one JSON answer per line.
ObjC.import("Cocoa"); ObjC.import("CoreGraphics");
const se = Application("System Events"), pause = (s) => $.NSThread.sleepForTimeInterval(s), post = (e) => $.CGEventPost($.kCGHIDEventTap, e);
let at = { x: 5, y: 5 };
function mouse(type, x, y, right, count) { const e = $.CGEventCreateMouseEvent(null, type, { x, y }, right ? $.kCGMouseButtonRight : $.kCGMouseButtonLeft); if (count) $.CGEventSetIntegerValueField(e, 1, count); post(e); at = { x, y }; }
const DO = {
  move({ x, y, n = 12 }) { const from = at; for (let i = 1; i <= n; i++) { mouse($.kCGEventMouseMoved, Math.round(from.x + (x - from.x) * i / n), Math.round(from.y + (y - from.y) * i / n)); pause(0.014); } },
  click({ x, y, right }) { DO.move({ x, y }); pause(0.1); mouse(right ? $.kCGEventRightMouseDown : $.kCGEventLeftMouseDown, x, y, right, 1); pause(0.07); mouse(right ? $.kCGEventRightMouseUp : $.kCGEventLeftMouseUp, x, y, right, 1); },
  wheel({ dy, n = 1 }) { for (let i = 0; i < n; i++) { post($.CGEventCreateScrollWheelEvent2(null, 1, 1, dy, 0, 0)); pause(0.06); } },
  key({ code, flags = 0 }) { for (const down of [true, false]) { const e = $.CGEventCreateKeyboardEvent(null, code, down); $.CGEventSetFlags(e, flags); post(e); pause(0.05); } },
  text({ text }) { for (const c of text) { se.keystroke(c); pause(0.06); } },
  windows() { return ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(1 | 16, 0))).map((w) => ({ pid: w.kCGWindowOwnerPID, app: w.kCGWindowOwnerName, layer: w.kCGWindowLayer, b: [w.kCGWindowBounds.X, w.kCGWindowBounds.Y, w.kCGWindowBounds.Width, w.kCGWindowBounds.Height] })); },
};
function run() {
  const input = $.NSFileHandle.fileHandleWithStandardInput, output = $.NSFileHandle.fileHandleWithStandardOutput; let text = "";
  for (;;) {
    const data = input.availableData; if (Number(data.length) === 0) return;
    text += $.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding).js;
    for (let i; (i = text.indexOf("\n")) >= 0;) { const line = text.slice(0, i); text = text.slice(i + 1); let answer; try { const c = JSON.parse(line); answer = { ok: DO[c.do](c) ?? null }; } catch (e) { answer = { error: String(e) }; } output.writeData($(JSON.stringify(answer) + "\n").dataUsingEncoding($.NSUTF8StringEncoding)); }
  }
}
