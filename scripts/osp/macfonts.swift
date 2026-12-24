// swift macfonts.swift <file with family names> <out.json>: what macOS says about its fonts
import AppKit
import CoreText
import Foundation

let extra = try! String(contentsOfFile: CommandLine.arguments[1], encoding: .utf8).split(separator: "\n").map(String.init)
var out: [String: Any] = [:]
let fm = NSFontManager.shared
out["os"] = ProcessInfo.processInfo.operatingSystemVersionString
out["languages"] = Locale.preferredLanguages

func be16(_ d: Data, _ i: Int) -> Int { return i + 1 < d.count ? Int(d[d.startIndex + i]) << 8 | Int(d[d.startIndex + i + 1]) : -1 }
func table(_ f: CTFont, _ tag: Int) -> Data? { return CTFontCopyTable(f, CTFontTableTag(tag), []) as Data? }
func num(_ d: NSDictionary, _ k: CFString) -> Double { return (d[k as String] as? NSNumber)?.doubleValue ?? -99 }

// Families: every member in AppKit's order, with AppKit's, Core Text's and the file's numbers.
let listed = fm.availableFontFamilies
var names = listed
for n in extra where !names.contains(n) { names.append(n) }
var families: [[Any]] = [], psnames = Set<String>()
for f in names {
  var faces: [[Any]] = []
  for m in fm.availableMembers(ofFontFamily: f) ?? [] {
    let ps = m[0] as! String, ct = CTFontCreateWithName(ps as CFString, 100, nil), t = CTFontCopyTraits(ct) as NSDictionary
    psnames.insert(ps)
    faces.append([ps, m[1], m[2], m[3], num(t, kCTFontSymbolicTrait), num(t, kCTFontWeightTrait), num(t, kCTFontWidthTrait), num(t, kCTFontSlantTrait),
                  table(ct, kCTFontTableOS2).map { be16($0, 4) } ?? -1, table(ct, kCTFontTableFvar) != nil, CTFontCopyFullName(ct) as String, CTFontCopyFamilyName(ct) as String,
                  CTFontCopyPostScriptName(ct) as String])
  }
  if !faces.isEmpty || extra.contains(f) { families.append([f, listed.contains(f), faces]) }
}
out["families"] = families
out["postscript"] = CTFontManagerCopyAvailablePostScriptNames() as! [String]

// The font for a character that the font of the page does not have.
func assigned() -> [UInt32] {
  var r: [UInt32] = []
  for v in UInt32(0x21)...UInt32(0x323AF) {
    guard let u = Unicode.Scalar(v) else { continue }
    switch u.properties.generalCategory { case .unassigned, .privateUse, .surrogate, .control: continue; default: r.append(v) }
  }
  return r + [0xE001, 0xF8FF, 0x378, 0xE0020, 0xE0067, 0xE0100]
}
let chars = assigned()
var fallback: [String: Any] = [:]
for base in ["Times-Roman", "Helvetica", "Courier", "Menlo-Regular", "Times-Bold", "Helvetica-Bold", "Times-Italic", ".AppleSystemUIFont"] {
  let font = base.hasPrefix(".") ? CTFontCreateUIFontForLanguage(.system, 100, nil)! : CTFontCreateWithName(base as CFString, 100, nil)
  var index: [String: Int] = [:], list: [String] = [], runs: [[Int]] = []
  for v in chars {
    let s = String(Character(Unicode.Scalar(v)!)) as CFString
    let n = CTFontCopyPostScriptName(CTFontCreateForString(font, s, CFRangeMake(0, CFStringGetLength(s)))) as String
    if index[n] == nil { index[n] = list.count; list.append(n) }
    let i = index[n]!
    if let l = runs.last, l[2] == i, l[1] + 1 == Int(v) { runs[runs.count - 1][1] = Int(v) } else { runs.append([Int(v), Int(v), i]) }
  }
  fallback[base] = ["fonts": list, "runs": runs]
}
out["fallback"] = fallback

// The cascade lists by language.
var cascade: [String: [String: [String]]] = [:]
for base in ["Times-Roman", "Helvetica", "Courier"] {
  var by: [String: [String]] = [:]
  for l in ["en", "ja", "ko", "zh-Hans", "zh-Hant", "zh-HK", "ar", "ur", "fa", "he", "th", "hi", "ru", "de", "fr", "vi", "tr"] {
    let c = CTFontCopyDefaultCascadeListForLanguages(CTFontCreateWithName(base as CFString, 100, nil), [l] as CFArray) as? [CTFontDescriptor] ?? []
    by[l] = c.map { CTFontDescriptorCopyAttribute($0, kCTFontNameAttribute) as? String ?? "?" }
  }
  cascade[base] = by
}
out["cascade"] = cascade

// Every font: its characters and their widths, in units of a thousandth of an em.
var faces: [[Any]] = []
for ps in psnames.union(CTFontManagerCopyAvailablePostScriptNames() as! [String]).sorted() {
  let f = CTFontCreateWithName(ps as CFString, 1000, nil)
  if CTFontCopyPostScriptName(f) as String != ps { continue }
  let set = CTFontCopyCharacterSet(f) as CharacterSet
  var cover: [[Int]] = [], widths: [[Double]] = []
  for v in UInt32(0x20)...UInt32(0x323AF) {
    guard let u = Unicode.Scalar(v), set.contains(u) else { continue }
    if let l = cover.last, l[1] + 1 == Int(v) { cover[cover.count - 1][1] = Int(v) } else { cover.append([Int(v), Int(v)]) }
    var c = Array(String(Character(u)).utf16), g = [CGGlyph](repeating: 0, count: c.count), a = [CGSize](repeating: .zero, count: 1)
    CTFontGetGlyphsForCharacters(f, &c, &g, c.count)
    CTFontGetAdvancesForGlyphs(f, .horizontal, [g[0]], &a, 1)
    let w = (Double(a[0].width) * 100).rounded() / 100
    if let l = widths.last, l[0] == w { widths[widths.count - 1][1] += 1 } else { widths.append([w, 1]) }
  }
  faces.append([ps, CTFontCopyName(f, kCTFontVersionNameKey) as String? ?? "", Double(CTFontGetUnitsPerEm(f)), CTFontGetGlyphCount(f), Double(CTFontGetAscent(f)), Double(CTFontGetDescent(f)),
                Double(CTFontGetLeading(f)), Double(CTFontGetXHeight(f)), Double(CTFontGetCapHeight(f)), table(f, kCTFontTableTrak) != nil, cover, widths])
}
out["faces"] = faces
try! JSONSerialization.data(withJSONObject: out).write(to: URL(fileURLWithPath: CommandLine.arguments[2]))
print("families", families.count, "faces", faces.count, "characters", chars.count)
