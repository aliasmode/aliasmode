// macfb2 <list of fonts> <out.json>: the font that Core Text takes for each character that a font lacks.
// A font is a PostScript name, file:<path>[:<wght>] or ui:<wght>:<italic>, the system font.
import CoreText
import Foundation

let bases = try! String(contentsOfFile: CommandLine.arguments[1], encoding: .utf8).split(separator: "\n").map(String.init)
var chars: [UInt32] = []
for v in UInt32(0x21)...UInt32(0x323AF) {
  guard let u = Unicode.Scalar(v) else { continue }
  switch u.properties.generalCategory { case .unassigned, .privateUse, .surrogate, .control: continue; default: chars.append(v) }
}
let strings = chars.map { String(Character(Unicode.Scalar($0)!)) as CFString }

func vary(_ font: CTFont, _ weight: Double) -> CTFont {
  let d = CTFontDescriptorCreateWithAttributes([kCTFontVariationAttribute: [0x7767_6874: weight]] as CFDictionary)
  return CTFontCreateCopyWithAttributes(font, 100, nil, d)
}

func make(_ base: String) -> CTFont? {
  let part = base.split(separator: ":").map(String.init)
  if part[0] == "ui" {
    var font = CTFontCreateUIFontForLanguage(.system, 100, nil)!
    let weight = Double(part[1])!
    var traits: CTFontSymbolicTraits = []
    if part[2] == "1" { traits.insert(.traitItalic) }
    if weight >= 600 { traits.insert(.traitBold) }
    if !traits.isEmpty, let other = CTFontCreateCopyWithSymbolicTraits(font, 100, nil, traits, traits) { font = other }
    return weight == 400 ? font : vary(font, weight)
  }
  if part[0] == "file" {
    guard let data = FileManager.default.contents(atPath: part[1]), let d = CTFontManagerCreateFontDescriptorFromData(data as CFData) else { return nil }
    let font = CTFontCreateWithFontDescriptor(d, 100, nil)
    return part.count > 2 ? vary(font, Double(part[2])!) : font
  }
  let font = CTFontCreateWithName(base as CFString, 100, nil)
  return (CTFontCopyPostScriptName(font) as String) == base ? font : nil
}

var out: [String: Any] = [:]
let lock = NSLock()
DispatchQueue.concurrentPerform(iterations: bases.count) { k in
  var index: [String: Int] = [:], list: [String] = [], runs: [[Int]] = [], own = "", traits = 0, weight = 0.0
  if let font = make(bases[k]) {
    own = CTFontCopyPostScriptName(font) as String
    traits = Int(CTFontGetSymbolicTraits(font).rawValue)
    weight = ((CTFontCopyTraits(font) as NSDictionary)[kCTFontWeightTrait] as? Double) ?? 9
    let small = bases[k].hasPrefix("file")
    for (at, v) in chars.enumerated() {
      if small && v >= 0x20000 { break }
      autoreleasepool {
        let n = CTFontCopyPostScriptName(CTFontCreateForString(font, strings[at], CFRangeMake(0, CFStringGetLength(strings[at])))) as String
        if index[n] == nil { index[n] = list.count; list.append(n) }
        let i = index[n]!
        if let l = runs.last, l[2] == i, l[1] + 1 == Int(v) { runs[runs.count - 1][1] = Int(v) } else { runs.append([Int(v), Int(v), i]) }
      }
    }
  }
  lock.lock(); out[bases[k]] = ["own": own, "traits": traits, "weight": weight, "fonts": list, "runs": runs]; lock.unlock()
}
try! JSONSerialization.data(withJSONObject: ["os": ProcessInfo.processInfo.operatingSystemVersionString, "chars": chars.count, "bases": out]).write(to: URL(fileURLWithPath: CommandLine.arguments[2]))
print("bases", out.count, "characters", chars.count)
