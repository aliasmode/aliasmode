(async () => {
  const o = {};
  document.documentElement.style.colorScheme = "light dark";
  document.body.innerHTML = '<div id=e contenteditable style="font:16px Arial;width:400px">one two  three four</div><button id=b accesskey=s>x</button><input id=i value="one two three"><textarea id=t rows=2 cols=10>a\nb\nc\nd\ne\nf\ng</textarea><select id=s size=3><option selected>a<option>b<option>c</select><div id=th style="width:100px;height:50px;overflow:scroll;scrollbar-width:thin"><div style="height:500px"></div></div><div id=au style="width:100px;height:50px;overflow:scroll"><div style="height:500px"></div></div>';
  const $ = x => document.getElementById(x), cs = (x, p) => getComputedStyle(x)[p];
  $("b").focus({ focusVisible: true }); o.ring = cs($("b"), "outlineColor") + " " + cs($("b"), "outlineStyle") + " " + cs($("b"), "outlineWidth") + " " + cs($("b"), "outlineOffset");
  const d = document.createElement("div"); document.body.append(d); d.style.color = "-webkit-focus-ring-color"; o.ringKeyword = cs(d, "color");
  o.accessKeyLabel = typeof $("b").accessKeyLabel + ":" + $("b").accessKeyLabel;
  $("s").focus(); o.option = cs($("s").options[0], "backgroundColor") + " " + cs($("s").options[0], "color");
  $("i").focus(); o.optionInactive = cs($("s").options[0], "backgroundColor") + " " + cs($("s").options[0], "color");
  o.thin = $("th").offsetWidth - $("th").clientWidth; o.auto = $("au").offsetWidth - $("au").clientWidth;
  const sel = getSelection(), tx = $("e").firstChild;
  const mod = (from, a, dir, g) => { sel.collapse(tx, from); sel.modify(a, dir, g); return sel.anchorOffset + "-" + sel.focusOffset; };
  o.wordForward = mod(0, "move", "forward", "word"); o.wordForwardExtend = mod(0, "extend", "forward", "word"); o.wordBackward = mod(8, "move", "backward", "word");
  // extend across the caret: from the middle of a word back, then forward
  sel.collapse(tx, 5); sel.modify("extend", "backward", "word"); sel.modify("extend", "forward", "word"); o.acrossCaret = sel.anchorOffset + "-" + sel.focusOffset;
  sel.collapse(tx, 5); sel.modify("extend", "backward", "line"); sel.modify("extend", "forward", "line"); o.acrossLine = sel.anchorOffset + "-" + sel.focusOffset;
  sel.collapse(tx, 5); sel.modify("extend", "forward", "character"); sel.modify("extend", "backward", "lineboundary"); o.boundaryGrows = sel.anchorOffset + "-" + sel.focusOffset;
  // textarea: up from the first line
  $("t").focus(); $("t").setSelectionRange(1, 1); sel.modify("move", "backward", "line"); o.upFromFirst = $("t").selectionStart + "-" + $("t").selectionEnd;
  $("t").setSelectionRange(12, 12); sel.modify("extend", "forward", "line"); o.downFromLast = $("t").selectionStart + "-" + $("t").selectionEnd + " " + $("t").selectionDirection;
  $("t").setSelectionRange(1, 3); o.direction = $("t").selectionDirection; $("t").setSelectionRange(1, 3, "none"); o.directionNone = $("t").selectionDirection;
  // style toggled by the start of the selection
  $("e").innerHTML = "<b>one</b> two"; $("e").focus(); sel.selectAllChildren($("e")); o.boldState = document.queryCommandState("bold"); document.execCommand("bold"); o.boldToggled = $("e").innerHTML;
  // smart delete, undo selects the text
  $("e").innerHTML = "one two three"; const n = $("e").firstChild; sel.setBaseAndExtent(n, 4, n, 7); document.execCommand("delete"); o.deleted = $("e").textContent.replace(/\u00a0/g, "_"); document.execCommand("undo"); o.undoSelects = sel.toString();
  $("e").innerHTML = "one two three"; const m2 = $("e").firstChild; sel.collapse(m2, 5); sel.modify("move", "backward", "word"); sel.modify("extend", "forward", "word"); o.wordSel = JSON.stringify(sel.toString()); document.execCommand("delete"); o.wordDeleted = $("e").textContent.replace(/\u00a0/g, "_");
  // a table before the caret
  $("e").innerHTML = "<table><tr><td>cell</td></tr></table><p id=p>text</p>"; sel.collapse(document.getElementById("p").firstChild, 0); document.execCommand("delete"); o.tableMerge = $("e").innerHTML.replace(/\s*id="?p"?/, "").slice(0, 120);
  o.image = typeof Notification === "undefined" ? "none" : "image" in Notification.prototype;
  for (const c of ["SelectedItem", "SelectedItemText", "Highlight", "HighlightText", "AccentColor", "AccentColorText", "ActiveText", "LinkText", "VisitedText", "ButtonFace", "ButtonBorder", "ButtonText", "Canvas", "CanvasText", "Field", "FieldText", "GrayText", "Mark", "MarkText"]) { d.style.color = ""; d.style.color = c; o[c] = cs(d, "color"); }
  o.media = ["prefers-reduced-motion:reduce", "prefers-reduced-transparency:reduce", "prefers-contrast:more", "inverted-colors:inverted", "forced-colors:active", "scripting:enabled", "update:fast", "overflow-block:scroll", "dynamic-range:high", "video-dynamic-range:high", "display-mode:browser", "any-hover:hover", "any-pointer:coarse"].filter(q => matchMedia(`(${q})`).matches).join(" ");
  const f = {}; for (const [n, h] of [["input", '<input>'], ["button", "<button>x</button>"], ["select", "<select><option>x</select>"], ["textarea", "<textarea></textarea>"], ["checkbox", "<input type=checkbox>"], ["radio", "<input type=radio>"], ["range", "<input type=range>"], ["color", "<input type=color>"], ["date", "<input type=date>"], ["time", "<input type=time>"], ["file", "<input type=file>"], ["search", "<input type=search>"], ["number", "<input type=number>"], ["progress", "<progress></progress>"], ["meter", "<meter></meter>"], ["list", "<select size=4><option>x</select>"], ["fieldset", "<fieldset><legend>x</legend></fieldset>"], ["hr", "<hr>"]]) { d.innerHTML = h; const el = d.firstChild, r = el.getBoundingClientRect(), c = getComputedStyle(el); f[n] = [r.width, r.height, c.font, c.padding, c.margin, c.border, c.borderRadius, c.boxSizing, c.lineHeight].join("|"); }
  o.forms = f;
  return o;
})()
