(async () => {
  const S = screen, W = S.width, H = S.height, z = (ms) => new Promise((r) => setTimeout(r, ms));
  const g = (w) => { try { const r = [w.screenX, w.screenY, w.outerWidth, w.outerHeight, w.innerWidth, w.innerHeight]; if ("mozInnerScreenX" in w) r.push(w.mozInnerScreenX, w.mozInnerScreenY); return r.join(","); } catch (e) { return String(e).slice(0, 60); } };
  const area = (o) => [S.width, S.height, S.availLeft, S.availTop, S.availWidth, S.availHeight].join(",");
  const cases = {
    size: "width=600,height=400", sizeTall: "width=600,height=5000", sizeWide: "width=9000,height=400", sizeHuge: "width=9000,height=9000", size734: `width=600,height=${H - 34}`,
    tiny: "width=10,height=10", neg: "width=-50,height=-50", zero: "width=0,height=0", w: "width=500", h: "height=300", popup: "popup=1", popupYes: "popup",
    place: "left=100,top=90", left: "left=100", top: "top=90", both: "width=500,height=300,left=200,top=150", x0: "width=500,height=300,left=0,top=0", neg2: "width=500,height=300,left=-300,top=-300",
    far: "width=500,height=300,left=9000,top=9000", edge: `width=500,height=300,left=${W - 250},top=${H - 150}`, leftOnly: "width=500,height=300,left=200", topOnly: "width=500,height=300,top=150",
    inner: "innerWidth=500,innerHeight=300", outer: "outerWidth=500,outerHeight=300", scr: "width=500,height=300,screenX=220,screenY=130", bars: "width=500,height=300,toolbar=1,location=1,menubar=1", bars0: "width=500,height=300,toolbar=0,location=0,menubar=0,status=0,resizable=0,scrollbars=0",
    center: `width=500,height=600,left=${(W - 500) / 2},top=${(H - 600) / 2}`, frac: "width=500.7,height=300.7,left=100.6,top=99.5", full: `width=${W},height=${H},left=0,top=0`, avail: `width=${S.availWidth},height=${S.availHeight}`, fullscreen: "fullscreen=yes,width=500,height=300", noopener: "",
  };
  delete cases.noopener;
  const out = { screen: area(), self: g(window) };
  const only = (globalThis.ONLY || "").split(",").filter(Boolean);
  for (const [k, f] of Object.entries(cases)) {
    if (only.length && !only.includes(k)) continue;
    const w = open("/x" + k, "_blank", f); if (!w) { out[k] = "blocked"; continue; }
    const now = g(w); let ev = []; const t0 = performance.now();
    for (let i = 0; i < 60 && !(w.document && w.document.readyState === "complete" && w.location.href !== "about:blank"); i++) await z(20);
    try { w.addEventListener("resize", () => ev.push(w.innerWidth + "x" + w.innerHeight)); } catch {}
    const load = g(w); await z(650);
    out[k] = g(w); out[k + ".load"] = load === out[k] ? "same" : load; out[k + ".sync"] = now === out[k] ? "same" : now; if (ev.length) out[k + ".ev"] = ev.join(" ");
    w.close(); await z(180);
  }
  out.selfEnd = g(window);
  return out;
})()
