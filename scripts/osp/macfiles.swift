// macfiles <out.json> <folder>: the files behind the fonts of a Mac; copies those in the last list below into <folder>
import CoreText
import Foundation

func path(_ font: CTFont) -> String { (CTFontCopyAttribute(font, kCTFontURLAttribute) as? URL)?.path ?? "?" }
func name(_ font: CTFont) -> String { CTFontCopyPostScriptName(font) as String }
let system = CTFontCreateUIFontForLanguage(.system, 1000, nil)!
let times = CTFontCreateWithName("Times-Roman" as CFString, 1000, nil)
var found: [String: [String]] = [:]
func add(_ font: CTFont, _ why: String) {
  found[path(font), default: []].append("\(name(font)) \(why)")
}
let characters: [UInt32] = [
  0x5D0, 0x531, 0x10D0, 0xD15, 0x915, 0xB95, 0x995, 0xC15, 0xC95, 0xA95, 0xA15, 0xB15, 0xD9A, 0xE01, 0xE81, 0x1780, 0x1000, 0x12A0, 0x1401,
  0x13A0, 0xF40, 0x1820, 0x710, 0x780, 0x2D30, 0xA000, 0x2E80, 0x21B8, 0x2474, 0x31A0, 0x61D, 0x627, 0x679, 0x4E00, 0x9FA5, 0x20021, 0xAC00,
  0x3042, 0x1F600, 0x1F1E6, 0x1FAE9, 0x2654, 0x1D400,
]
for base in [system, times] {
  for character in characters {
    let text = String(UnicodeScalar(character)!) as CFString
    add(CTFontCreateForString(base, text, CFRange(location: 0, length: CFStringGetLength(text))), "\(name(base)) \(String(character, radix: 16))")
  }
}
for ps in CTFontManagerCopyAvailablePostScriptNames() as! [String] { add(CTFontCreateWithName(ps as CFString, 1000, nil), ps) }
for ps in ["PingFangSC-Regular", "PingFangTC-Regular", "PingFangHK-Regular", "PingFangMO-Regular", "AppleColorEmoji", ".SFNS-Regular"] {
  add(CTFontCreateWithName(ps as CFString, 1000, nil), "asked \(ps)")
}
let files = FileManager.default
var sizes: [String: Int] = [:]
for file in found.keys { sizes[file] = ((try? files.attributesOfItem(atPath: file))?[.size] as? Int) ?? -1 }
let folder = CommandLine.arguments[2]
let wanted = ["PingFang", "Zither", "CJKSymbols", "SFHebrew", "SFArmenian", "SFGeorgian", "DecoType", "SF-Hebrew", "NotoSansSyriac"]
for file in found.keys.sorted() where wanted.contains(where: { file.contains($0) }) {
  do { try files.copyItem(atPath: file, toPath: folder + "/" + (file as NSString).lastPathComponent) } catch { print("not copied", file, error) }
}
try! JSONSerialization.data(withJSONObject: ["files": found, "sizes": sizes], options: [.sortedKeys, .prettyPrinted]).write(to: URL(fileURLWithPath: CommandLine.arguments[1]))
print(found.count, "files")
for file in found.keys.sorted() where !file.hasPrefix("/System/Library/Fonts/") { print(sizes[file]!, file, found[file]!.count, found[file]![0]) }
