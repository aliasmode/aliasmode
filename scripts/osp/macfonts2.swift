// swift macfonts2.swift lists|styles|names|pingfang <families.json> <names.json> <out.json> | runs <out.json>: more questions to macOS about its fonts
import AppKit
import CoreText
import Foundation

let args = CommandLine.arguments
var out: [String: Any] = [:]
let fm = NSFontManager.shared
out["os"] = ProcessInfo.processInfo.operatingSystemVersionString
out["languages"] = Locale.preferredLanguages

func ps(_ f: CTFont) -> String { return CTFontCopyPostScriptName(f) as String }
func traits(_ f: CTFont) -> NSDictionary { return CTFontCopyTraits(f) as NSDictionary }
func num(_ d: NSDictionary, _ k: CFString) -> Double { return (d[k as String] as? NSNumber)?.doubleValue ?? -99 }
func base(_ n: String) -> CTFont { return n.hasPrefix(".Apple") ? CTFontCreateUIFontForLanguage(.system, 100, nil)! : CTFontCreateWithName(n as CFString, 100, nil) }
func save(_ path: String) { try! JSONSerialization.data(withJSONObject: out).write(to: URL(fileURLWithPath: path)) }
let bases = ["Times-Roman", "Helvetica", "Courier", ".AppleSystemUIFont"]

func assigned(_ ranges: [ClosedRange<UInt32>]) -> [UInt32] {
  var r: [UInt32] = []
  for range in ranges { for v in range {
    guard let u = Unicode.Scalar(v) else { continue }
    switch u.properties.generalCategory { case .unassigned, .privateUse, .surrogate, .control: continue; default: r.append(v) }
  } }
  return r
}
func runs(_ font: CTFont, _ chars: [UInt32]) -> [String: Any] {
  var index: [String: Int] = [:], list: [String] = [], runs: [[Int]] = []
  for v in chars {
    let s = String(Character(Unicode.Scalar(v)!)) as CFString
    let n = ps(CTFontCreateForString(font, s, CFRangeMake(0, CFStringGetLength(s))))
    if index[n] == nil { index[n] = list.count; list.append(n) }
    let i = index[n]!
    if let l = runs.last, l[2] == i, l[1] + 1 == Int(v) { runs[runs.count - 1][1] = Int(v) } else { runs.append([Int(v), Int(v), i]) }
  }
  return ["fonts": list, "runs": runs]
}

if args[1] == "runs" {
  let chars = assigned([0x21...0x323AF])
  var r: [String: Any] = [:]
  for b in bases { r[b] = runs(base(b), chars) }
  out["runs"] = r
  save(args[2]); print(out["languages"]!); exit(0)
}

// The cascade list that each font has.
var families: Set<String> = Set(fm.availableFontFamilies)
var faces: [String] = []
for f in families.union(try! JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: args[2]))) as! [String]) {
  for m in fm.availableMembers(ofFontFamily: f) ?? [] { faces.append(m[0] as! String); families.insert(f) }
}
if args[1] == "lists" {
var lists: [String: Int] = [:], listed: [String] = [], classes: [String: Int] = [:]
for n in Set(faces).union(bases).sorted() {
  let c = CTFontCopyDefaultCascadeListForLanguages(base(n), ["en"] as CFArray) as? [CTFontDescriptor] ?? []
  let s = c.map { CTFontDescriptorCopyAttribute($0, kCTFontNameAttribute) as? String ?? "?" }.joined(separator: " ")
  if lists[s] == nil { lists[s] = listed.count; listed.append(s) }
  classes[n] = lists[s]!
}
out["lists"] = listed; out["classes"] = classes

// Arabic with a content language, and emoji as text.
var arabic: [String: Any] = [:]
let letters = assigned([0x600...0x8FF, 0xFB50...0xFEFF, 0x10E60...0x10EFF, 0x1EE00...0x1EEFF])
for l in ["ar", "ur"] { for b in bases {
  let f = base(b), c = CTFontCopyDefaultCascadeListForLanguages(f, [l] as CFArray)!
  let d = CTFontDescriptorCreateWithAttributes([kCTFontCascadeListAttribute: c] as CFDictionary)
  arabic[l + " " + b] = runs(CTFontCreateCopyWithAttributes(f, 100, nil, d), letters)
} }
out["arabic"] = arabic
let emoji = assigned([0x21...0x1FBFF]).filter { Unicode.Scalar($0)!.properties.isEmoji }
for n in ["AppleColorEmoji", ".AppleColorEmojiUI"] {
  let c = CTFontCopyDefaultCascadeListForLanguages(CTFontCreateWithName(n as CFString, 100, nil), ["en"] as CFArray)!
  let d = CTFontDescriptorCreateWithAttributes([kCTFontNameAttribute: "Apple Symbols", kCTFontCascadeListAttribute: c] as CFDictionary)
  out["emoji " + n] = runs(CTFontCreateWithFontDescriptor(d, 100, nil), emoji)
}

}

// The best style of a family, as Chrome asks for it when a character's font has another style.
if args[1] == "styles" {
let weights: [Double] = [-0.80, -0.60, -0.40, 0, 0.23, 0.30, 0.40, 0.56, 0.62].map { Double(Float($0)) }
var styles: [String: Any] = [:], baseTraits: [String: Double] = [:]
var shapes: [(String, UInt32)] = [("0", 0)]
for n in ["ArialMT", "Times-Roman", "Menlo-Regular"] { let t = CTFontGetSymbolicTraits(base(n)).rawValue; baseTraits[n] = Double(t); shapes.append((n, t)) }
for f in families.sorted() {
  var rows: [[Any]] = []
  for (n, t) in shapes { for style in [UInt32(0), 1, 2, 3, 0x40, 0x42] { for (i, w) in weights.enumerated() {
    if n != "0" && i != 3 && i != 6 || style >= 0x40 && n != "0" { continue }
    let a: [CFString: Any] = [kCTFontFamilyNameAttribute: f, kCTFontTraitsAttribute: [kCTFontSymbolicTrait: NSNumber(value: t | style), kCTFontWeightTrait: NSNumber(value: w)] as [CFString: Any]]
    rows.append([n, style, i, ps(CTFontCreateWithFontDescriptor(CTFontDescriptorCreateWithAttributes(a as CFDictionary), 100, nil))])
  } } }
  styles[f] = rows
}
out["styles"] = styles; out["traits"] = baseTraits

}

// Names in every language.
if args[1] == "names" {
let names = try! JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: args[3]))) as! [String]
var known: [String: Any] = [:]
for n in names {
  let m = fm.availableMembers(ofFontFamily: n) ?? [], f = CTFontCreateWithName(n as CFString, 100, nil)
  known[n] = [m.first.map { $0[0] as! String } ?? "", ps(f), CTFontCopyFullName(f) as String]
}
out["names"] = known; out["available"] = fm.availableFonts

}

// PingFang by size: widths of all its characters but the usual ideographs, and boxes.
if args[1] == "pingfang" {
var pf: [String: Any] = [:]
for r in ["SC", "TC", "HK", "MO"] { for w in ["Ultralight", "Thin", "Light", "Regular", "Medium", "Semibold"] {
  let n = "PingFang\(r)-\(w)"; let big = CTFontCreateWithName(n as CFString, 1000, nil); if ps(big) != n { continue }
  let set = CTFontCopyCharacterSet(big) as CharacterSet
  let chars = (UInt32(0x20)...UInt32(0x323AF)).filter { v in guard let u = Unicode.Scalar(v), set.contains(u), v < 0x10000 else { return false }; return v < 0x3400 || v > 0x9FFF || v % 512 == 0 || v == 0x4E2D }
  var g: [CGGlyph] = []
  for v in chars { var c = Array(String(Character(Unicode.Scalar(v)!)).utf16), x = [CGGlyph](repeating: 0, count: 2); CTFontGetGlyphsForCharacters(big, &c, &x, c.count); g.append(x[0]) }
  var bySize: [String: [Double]] = [:]
  let all = r == "SC" && (w == "Regular" || w == "Semibold")
  for s in all ? Array(6...40) + [48, 64, 96, 128, 200, 500, 1000] : [16, 100, 1000] {
    let f = CTFontCreateWithName(n as CFString, CGFloat(s), nil); var a = [CGSize](repeating: .zero, count: g.count)
    CTFontGetAdvancesForGlyphs(f, .horizontal, g, &a, g.count)
    bySize[String(s)] = a.map { (Double($0.width) * 100000 / Double(s)).rounded() / 100 }
  }
  var b = [CGRect](repeating: .zero, count: g.count); CTFontGetBoundingRectsForGlyphs(big, .horizontal, g, &b, g.count)
  pf[n] = ["chars": chars, "widths": bySize, "boxes": b.map { [$0.minX, $0.minY, $0.maxX, $0.maxY].map { (Double($0) * 10).rounded() / 10 } },
           "tables": (CTFontCopyAvailableTables(big, []) as? [NSNumber] ?? []).map { t in String(bytes: [24, 16, 8, 0].map { UInt8(t.uint32Value >> $0 & 255) }, encoding: .ascii)! }]
} }
out["pingfang"] = pf
}
save(args[4]); print(args[1], out.keys.sorted())
