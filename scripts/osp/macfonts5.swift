// swift macfonts5.swift web <folder> <out.json> | runs <out.json> <font files>: which fonts stand in for a font of a page, and the traits of system-ui
import AppKit
import CoreText
import Foundation

let args = CommandLine.arguments
var out: [String: Any] = ["os": ProcessInfo.processInfo.operatingSystemVersionString, "languages": Locale.preferredLanguages]
func ps(_ f: CTFont) -> String { return CTFontCopyPostScriptName(f) as String }
func weight(_ f: CTFont) -> Double { return ((CTFontCopyTraits(f) as NSDictionary)[kCTFontWeightTrait as String] as? NSNumber)?.doubleValue ?? -99 }
func save(_ path: String) { try! JSONSerialization.data(withJSONObject: out).write(to: URL(fileURLWithPath: path)) }
func web(_ path: String) -> CTFont? {
  guard let data = try? Data(contentsOf: URL(fileURLWithPath: path)), let d = CTFontManagerCreateFontDescriptorFromData(data as CFData) else { return nil }
  return CTFontCreateWithFontDescriptor(d, 100, nil)
}
func answer(_ font: CTFont, _ v: UInt32) -> String {
  let s = String(Character(Unicode.Scalar(v)!)) as CFString
  return ps(CTFontCreateForString(font, s, CFRangeMake(0, CFStringGetLength(s))))
}
if args[1] == "web" {
  var lists: [String: Int] = [:], listed: [String] = [], rows: [[Any]] = []
  for name in try! FileManager.default.contentsOfDirectory(atPath: args[2]).sorted() where name.hasSuffix(".ttf") {
    guard let f = web(args[2] + "/" + name) else { rows.append([name, "no font"]); continue }
    let c = CTFontCopyDefaultCascadeListForLanguages(f, ["en"] as CFArray) as? [CTFontDescriptor] ?? []
    let s = c.map { CTFontDescriptorCopyAttribute($0, kCTFontNameAttribute) as? String ?? "?" }.joined(separator: " ")
    if lists[s] == nil { lists[s] = listed.count; listed.append(s) }
    // Greek, Cyrillic, Hebrew, Arabic, Thai, Devanagari, a hiragana, an ideograph, Hangul, arrows, a check mark, a box, an emoji
    let some = [0x3B1, 0x416, 0x5D0, 0x627, 0xE01, 0x905, 0x3042, 0x4E2D, 0xAC00, 0x2192, 0x2713, 0x25A0, 0x1F600, 0x20AC, 0x2022].map { answer(f, UInt32($0)) }
    let t = CTFontCopyTraits(f) as NSDictionary
    let more = [kCTFontWidthTrait, kCTFontSlantTrait].map { (t[$0 as String] as? NSNumber)?.doubleValue ?? -99 }
    rows.append([name, ps(f), CTFontGetSymbolicTraits(f).rawValue, weight(f), lists[s]!, some, more])
  }
  out["lists"] = listed; out["fonts"] = rows
  // The bold trait of system-ui at the weights between.
  var ui: [[Any]] = []
  for italic in [false, true] { for w in [100, 300, 400, 410, 450, 500, 501, 510, 550, 590, 599, 600, 601, 650, 700, 800, 900, 1000] {
    var f = CTFontCreateUIFontForLanguage(.system, 16, nil)!
    var t: CTFontSymbolicTraits = []
    if italic { t.insert(.traitItalic) }
    if w >= 600 { t.insert(.traitBold) }
    if t.rawValue != 0 { f = CTFontCreateCopyWithSymbolicTraits(f, 16, nil, t, t)! }
    if w != 400 {
      let d = CTFontDescriptorCreateWithAttributes([kCTFontVariationAttribute: [NSNumber(value: 0x77676874): NSNumber(value: Float(w))]] as CFDictionary)
      f = CTFontCreateCopyWithAttributes(f, 16, nil, d)
    }
    ui.append([italic, w, ps(f), CTFontGetSymbolicTraits(f).rawValue, weight(f), CTFontCopyFamilyName(f) as String])
  } }
  out["ui"] = ui
  save(args[3]); print(rows.count, listed.count); exit(0)
}
var chars: [UInt32] = []
for range in [0x21...0xFFFF, 0x1D400...0x1D7FF, 0x1F000...0x1FBFF, 0x20000...0x200FF] as [ClosedRange<UInt32>] { for v in range {
  guard let u = Unicode.Scalar(v) else { continue }
  switch u.properties.generalCategory { case .unassigned, .privateUse, .surrogate, .control: continue; default: chars.append(v) }
} }
var r: [String: Any] = [:]
for path in args[3...] {
  guard let f = web(path) else { continue }
  var index: [String: Int] = [:], list: [String] = [], runs: [[Int]] = []
  for v in chars {
    let n = answer(f, v)
    if index[n] == nil { index[n] = list.count; list.append(n) }
    if let l = runs.last, l[2] == index[n]!, l[1] + 1 == Int(v) { runs[runs.count - 1][1] = Int(v) } else { runs.append([Int(v), Int(v), index[n]!]) }
  }
  r[(path as NSString).lastPathComponent] = ["fonts": list, "runs": runs]
}
out["runs"] = r; save(args[2]); print(r.keys)
