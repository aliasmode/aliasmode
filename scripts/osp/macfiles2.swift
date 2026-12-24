// macfiles2 <names.txt> <out.json> <folder>: the file behind each font name; copies the files outside /System/Library/Fonts into <folder>
import CoreText
import Foundation

let names = try! String(contentsOfFile: CommandLine.arguments[1], encoding: .utf8).split(separator: "\n").map(String.init)
var found: [String: [String]] = [:]
for name in names {
  let font = CTFontCreateWithName(name as CFString, 100, nil)
  let path = (CTFontCopyAttribute(font, kCTFontURLAttribute) as? URL)?.path ?? "?"
  let got = CTFontCopyPostScriptName(font) as String
  found[path, default: []].append(got == name ? name : "\(name)=>\(got)")
}
for path in found.keys.sorted() where !path.hasPrefix("/System/Library/Fonts/") {
  print(path, found[path]!.count, found[path]!.prefix(4))
  let to = CommandLine.arguments[3] + "/" + (path as NSString).lastPathComponent
  do { try FileManager.default.copyItem(atPath: path, toPath: to) } catch { print("not copied", error) }
}
try! JSONSerialization.data(withJSONObject: found, options: [.sortedKeys, .prettyPrinted]).write(to: URL(fileURLWithPath: CommandLine.arguments[2]))
