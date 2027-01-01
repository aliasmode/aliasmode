(async () => {
  const S = screen, W = S.width, H = S.height, z = (ms) => new Promise((r) => setTimeout(r, ms)), out = {};
  const g = (w) => { try { const r = [w.screenX, w.screenY, w.outerWidth, w.outerHeight, w.innerWidth, w.innerHeight]; if ("mozInnerScreenX" in w) r.push(w.mozInnerScreenX, w.mozInnerScreenY); return r.join(","); } catch (e) { return String(e).slice(0, 60); } };
  const ready = async (w) => { for (let i = 0; i < 80; i++) { try { if (w.document && w.document.readyState === "complete" && w.location.href !== "about:blank") break; } catch {} await z(20); } await z(500); };
  out.screen = [S.width, S.height, S.availLeft, S.availTop, S.availWidth, S.availHeight].join(","); out.self = g(window);
  // one window, moved and resized
  let w = open("/xa", "_blank", "width=500,height=300,left=200,top=150"); if (!w) return { blocked: 1 }; await ready(w); out.start = g(w);
  const ev = []; let t = 0; w.addEventListener("resize", () => ev.push(w.innerWidth + "x" + w.innerHeight)); w.visualViewport.addEventListener("resize", () => ev.push("vv")); w.matchMedia("(min-width: 600px)").addEventListener("change", () => ev.push("mq"));
  const step = async (k, f) => { ev.length = 0; let e = ""; try { f(); } catch (x) { e = " " + x.name; } const now = g(w); await z(450); out[k] = g(w) + e; out[k + ".sync"] = now === g(w) ? "same" : now; out[k + ".ev"] = ev.join(" "); };
  await step("moveTo", () => w.moveTo(300, 200)); await step("moveBy", () => w.moveBy(-30, 20)); await step("moveNeg", () => w.moveTo(-500, -500)); await step("moveFar", () => w.moveTo(9000, 9000)); await step("moveEdge", () => w.moveTo(W - 100, H - 100)); await step("moveByFar", () => w.moveBy(-9000, 0));
  await step("resizeTo", () => w.resizeTo(700, 450)); await step("resizeBy", () => w.resizeBy(-60, 40)); await step("resizeTiny", () => w.resizeTo(10, 10)); await step("resizeHuge", () => w.resizeTo(9000, 9000)); await step("resizeBack", () => w.resizeTo(500, 366)); await step("moveMid", () => w.moveTo(400, 300)); await step("growAtEdge", () => w.resizeTo(W - 100, 400)); await step("resizeScreen", () => w.resizeTo(W, H)); await step("resizeAvail", () => { w.moveTo(S.availLeft, S.availTop); w.resizeTo(S.availWidth, S.availHeight); }); await step("two", () => { w.resizeTo(480, 360); w.moveTo(330, 210); });
  const v = w.visualViewport; out.mq = [w.matchMedia(`(width: ${w.innerWidth}px)`).matches, w.matchMedia(`(height: ${w.innerHeight}px)`).matches, w.matchMedia(`(device-width: ${W}px)`).matches, w.matchMedia(`(device-height: ${H}px)`).matches, v.width, v.height, w.screenLeft === w.screenX, w.screenTop === w.screenY, w.screen.width, w.screen.availHeight].join(",");
  // from the pop-up, another one
  const c = w.open("/xb", "_blank", "width=400,height=250"); if (c) { await ready(c); out.child = g(c) + " from " + g(w); const c2 = c.open("/xb2", "_blank", "popup"); if (c2) { await ready(c2); out.grandchild = g(c2) + " from " + g(c); c2.close(); } c.close(); } w.close(); await z(250);
  // several in a row, kept open
  const many = []; for (let i = 0; i < 5; i++) { const x = open("/xm" + i, "_blank", "width=420,height=260"); if (x) { await ready(x); many.push(x); } } out.row = many.map(g).join(" ; "); many.forEach((x) => x.close()); await z(300);
  const fast = []; for (let i = 0; i < 3; i++) fast.push(open("/xq" + i, "_blank", "width=420,height=260,left=100,top=100")); for (const x of fast) if (x) await ready(x); out.fast = fast.map((x) => x && g(x)).join(" ; "); fast.forEach((x) => x && x.close()); await z(300);
  // a named window used again, with another size
  const n = open("/xn", "nam", "width=420,height=260,left=120,top=110"); await ready(n); open("/xn2", "nam", "width=600,height=400,left=10,top=10"); await z(500); out.again = g(n); n.close(); await z(250);
  // from a frame
  const f = document.createElement("iframe"); f.src = "/xf"; f.style.cssText = "width:300px;height:200px;position:absolute;left:50px;top:60px"; document.body.append(f); await new Promise((r) => { f.onload = r; }); out.frame = g(f.contentWindow); const p = f.contentWindow.open("/xg", "_blank", "width=420,height=260"); if (p) { await ready(p); out.fromFrame = g(p); p.close(); } await z(200);
  // written into, without an address
  const a = open("", "_blank", "width=420,height=260,left=80,top=70"); a.document.write("<title>a</title>hello<script>opener.atWrite=[screenX,screenY,outerWidth,outerHeight,innerWidth,innerHeight].join()<\/script>"); a.document.close(); out.write = window.atWrite; await z(500); out.writeLate = g(a); a.close();
  await z(200); out.selfMove = (moveTo(5, 5), resizeTo(400, 400), await z(300), g(window));
  return out;
})()
