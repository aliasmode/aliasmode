(async () => { const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), V = (w) => [w.outerWidth - w.innerWidth, w.outerHeight - w.innerHeight, w.outerWidth, w.outerHeight, w.innerWidth, w.innerHeight, w.screenX, w.screenY, w.mozInnerScreenX, w.mozInnerScreenY, w.toolbar.visible, w.devicePixelRatio];
  const out = { main: V(window), avail: [screen.width, screen.height, screen.availLeft, screen.availTop, screen.availWidth, screen.availHeight] };
  for (const [n, f] of [["placed", "width=500,height=400,left=120,top=90"], ["plain", "popup"], ["outer", "outerWidth=600,outerHeight=500,left=60,top=60"], ["half", "width=500,left=60,top=60"], ["big", "width=5000,height=5000,left=0,top=0"], ["low", "width=300,height=200,left=5000,top=5000"], ["tab", ""]]) {
    const w = open("about:blank", "", f); if (!w) { out[n] = "blocked"; continue; } await sleep(1500); out[n] = V(w);
    if (n === "placed") { w.moveTo(200, 150); await sleep(600); out.moved = V(w); w.resizeTo(600, 500); await sleep(600); out.sized = V(w); w.moveBy(10, 10); await sleep(500); out.by = V(w); }
    w.close(); await sleep(400);
  }
  out.after = V(window); return out; })()
