(async()=>({read:(([same, unlisted, characters, system, lines]) => {
  const text = document.createElement("canvas").getContext("2d");
  const wide = (font, letters) => { text.font = font; return text.measureText(letters).width; };
  const r = { same: {}, unlisted: {}, characters: {}, system: {}, lines: {}, hyphen: {} };
  for (const [one, other] of Object.entries(same)) r.same[one] = [one, other].map((font) => wide(font, "Hamburgefonstiv 0123"));
  for (const name of unlisted) r.unlisted[name] = [name, "No Such Font"].map((family) => wide(`100px '${family}'`, "Hamburgefonstiv 0123"));
  for (const [base, letters] of Object.entries(characters)) for (const [letter, font] of Object.entries(letters))
    r.characters[`${base} ${letter}`] = [base, font].map((family) => wide(`100px '${family}'`, letter));
  for (const font of system) r.system[font] = wide(`${font} system-ui`, "Hamburgefonstiv 0123");
  for (const family of lines) {
    const line = document.createElement("p");
    line.style.cssText = `position:absolute;margin:0;font:100px ${family}`;
    line.textContent = "x";
    document.body.append(line);
    r.lines[family] = line.getBoundingClientRect().height;
    line.remove();
  }
  // Arial has no hyphen but the minus of the keyboard.
  for (const letter of ["\u2010", "\u2011"]) r.hyphen[letter.codePointAt().toString(16)] = [letter, "-"].map((l) => wide("100px Arial", l));
  return r;
})([{"100px Helvetica-Bold": "bold 100px Helvetica", "100px Times-Roman": "100px Times", "100px Baskerville-Italic": "italic 100px Baskerville", "300 100px Helvetica": "100px Helvetica-Light", "900 100px Avenir": "100px 'Avenir Black'", "100px '\u30d2\u30e9\u30ae\u30ce\u89d2\u30b4 ProN'": "100px 'Hiragino Kaku Gothic ProN'", "100px '\u82f9\u65b9-\u7b80'": "100px 'PingFang SC'", "100px BlinkMacSystemFont": "100px system-ui", "100px cursive": "100px 'Apple Chancery'", "100px fantasy": "100px Papyrus", "100px math": "100px 'STIX Two Math'", "100px '.SF NS'": "100px 'No Such Font'", "100px '-apple-system'": "100px 'No Such Font'"}, ["Athelas", "Seravek", "Charter", "Marion", "Superclarendon", "Iowan Old Style"], {"Arial": {"\u0e01": "Thonburi", "\uac00": "Apple SD Gothic Neo", "\u0905": "Kohinoor Devanagari", "\u1000": "Noto Sans Myanmar", "\u13a0": "Galvji", "\u1200": "Kefa", "\u2654": "Menlo", "\u2713": "Lucida Grande", "\u0e81": "Lao Sangam MN"}, "Times New Roman": {"\u0e01": "Thonburi", "\uac00": "AppleMyungjo", "\u0905": "ITF Devanagari", "\u1000": "Noto Serif Myanmar", "\u13a0": "Galvji", "\u1200": "Kefa", "\u2654": "Menlo", "\u2713": "Zapf Dingbats", "\u0e81": "Lao MN"}}, ["11px", "13px", "20px", "40px", "600 11px", "600 13px", "600 20px", "600 40px", "bold 11px", "bold 13px", "bold 20px", "bold 40px", "italic 11px", "italic 13px", "italic 20px", "italic 40px"], ["Times", "Helvetica", "Courier", "Arial", "Menlo", "system-ui", "'Apple Color Emoji'"]]),local:await (async (names) => {
  const found = [];
  for (const name of names) await new FontFace("f", `local("${name}")`).load().then(() => found.push(name), () => {});
  return found;
})(["Helvetica Bold", "Helvetica-Bold", "Athelas-Regular", "Athelas Regular", "Athelas", "LastResort", ".SFNS-Regular", "Helvetica Fat", "Times Roman", "Times-Roman", "Avenir Next Heavy", "PingFangSC-Regular", "PingFang SC Regular"])}))()