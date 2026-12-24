// pack.swift <folder of fonts>: how Core Text sees each font of a font pack, and which file it opens by name
import CoreGraphics
import CoreText
import Foundation

let folder = URL(fileURLWithPath: CommandLine.arguments[1])
let files = try! FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil).sorted { $0.path < $1.path }
var faces: [(URL, CTFontDescriptor)] = []
for file in files {
  for d in (CTFontManagerCreateFontDescriptorsFromURL(file as CFURL) as? [CTFontDescriptor]) ?? [] { faces.append((file, d)) }
}
func attribute(_ d: CTFontDescriptor, _ key: CFString) -> Any? { CTFontDescriptorCopyAttribute(d, key) }
func file(_ f: CTFont) -> URL? { CTFontCopyAttribute(f, kCTFontURLAttribute) as? URL }
func table(_ f: CTFont, _ t: Int) -> Data? { CTFontCopyTable(f, CTFontTableTag(t), []) as Data? }
let system = Dictionary(grouping: faces, by: { attribute($0.1, kCTFontNameAttribute) as? String ?? "" })
var before: [String: String] = [:]
var keep: [Any] = []  // the system's fonts stay in use
for name in system.keys { if let f = CGFont(name as CFString) { let c = CTFontCreateWithGraphicsFont(f, 12, nil, nil); before[name] = file(c)?.path ?? "no file"; if CommandLine.arguments.count > 2 { keep.append(f); keep.append(c); keep.append(CTFontCreateWithName(name as CFString, 12, nil)) } } }
if CommandLine.arguments.last == "supplemental" {  // as Firefox does at start
  let apple = try! FileManager.default.contentsOfDirectory(at: URL(fileURLWithPath: "/System/Library/Fonts/Supplemental"), includingPropertiesForKeys: nil)
  CTFontManagerRegisterFontURLs(apple as CFArray, .process, false) { _, _ in true }
  Thread.sleep(forTimeInterval: 1)
}
CTFontManagerRegisterFontURLs(files as CFArray, .process, false) { errors, done in
  for e in (errors as? [NSError]) ?? [] { print("REGISTER", e.code, e.localizedDescription) }
  return true
}
Thread.sleep(forTimeInterval: 2)
for (url, d) in faces {
  let name = attribute(d, kCTFontNameAttribute) as? String ?? "", family = attribute(d, kCTFontFamilyNameAttribute) as? String ?? "", style = attribute(d, kCTFontStyleNameAttribute) as? String ?? ""
  let traits = attribute(d, kCTFontTraitsAttribute) as? [String: Any] ?? [:]
  let own = CTFontCreateWithFontDescriptor(d, 0, nil), graphics = CTFontCopyGraphicsFont(own, nil)
  let again = CTFontCreateWithGraphicsFont(graphics, 0, nil, nil)
  var byName = "none"
  if let f = CGFont(name as CFString) { let u = file(CTFontCreateWithGraphicsFont(f, 0, nil, nil)); byName = u == nil ? "no file" : u!.lastPathComponent + (u!.path.hasPrefix(folder.path) ? "" : " IN \(u!.deletingLastPathComponent().path)") }
  let os2 = table(own, kCTFontTableOS2).map { $0.withUnsafeBytes { b in "\(UInt16(bigEndian: b.loadUnaligned(fromByteOffset: 4, as: UInt16.self)))/\(UInt16(bigEndian: b.loadUnaligned(fromByteOffset: 6, as: UInt16.self)))/\(UInt16(bigEndian: b.loadUnaligned(fromByteOffset: 62, as: UInt16.self)))" } } ?? "-"
  print("FACE", [url.lastPathComponent, family, style, name, traits[kCTFontWeightTrait as String].map { "\($0)" } ?? "-", traits[kCTFontWidthTrait as String].map { "\($0)" } ?? "-", os2,
    table(own, kCTFontTableFvar) == nil ? "-" : "variable", "\(CTFontCopyVariation(own) as? [NSNumber: NSNumber] ?? [:])".replacingOccurrences(of: "\n", with: ""),
    file(own)?.path == url.path ? "own" : "OTHER \(file(own)?.path ?? "nil")", file(again)?.path == url.path ? "own" : "OTHER \(file(again)?.path ?? "nil")",
    byName == url.lastPathComponent ? "own" : byName, before[name] ?? "", "\(CTFontManagerGetScopeForURL((file(again) ?? url) as CFURL).rawValue)"].joined(separator: "|"))
}
for family in ["Arial", "Times New Roman", "Segoe UI", "Segoe UI Variable", "Symbol", "Candara", "Bahnschrift"] {
  let q = CTFontDescriptorCreateWithAttributes([kCTFontFamilyNameAttribute: family] as CFDictionary)
  for d in (CTFontDescriptorCreateMatchingFontDescriptors(q, nil) as? [CTFontDescriptor]) ?? [] { print("MATCH", family, attribute(d, kCTFontNameAttribute) ?? "", (attribute(d, kCTFontURLAttribute) as? URL)?.path ?? "nil") }
}
