// every face that Core Text lists: family, PostScript name, style, weight, width, slant, symbolic traits
import CoreText
import Foundation
let families = CTFontManagerCopyAvailableFontFamilyNames() as! [String]
for f in families.sorted() {
  let d = CTFontDescriptorCreateWithAttributes([kCTFontFamilyNameAttribute as String: f] as CFDictionary)
  guard let m = CTFontDescriptorCreateMatchingFontDescriptors(d, nil) as? [CTFontDescriptor] else { continue }
  for x in m {
    let n = CTFontDescriptorCopyAttribute(x, kCTFontNameAttribute) as? String ?? "-"
    let s = CTFontDescriptorCopyAttribute(x, kCTFontStyleNameAttribute) as? String ?? "-"
    let t = CTFontDescriptorCopyAttribute(x, kCTFontTraitsAttribute) as? [String: Any] ?? [:]
    let w = (t[kCTFontWeightTrait as String] as? NSNumber)?.doubleValue ?? 9
    let wd = (t[kCTFontWidthTrait as String] as? NSNumber)?.doubleValue ?? 9
    let sl = (t[kCTFontSlantTrait as String] as? NSNumber)?.doubleValue ?? 9
    let sy = (t[kCTFontSymbolicTrait as String] as? NSNumber)?.uint32Value ?? 0
    print("FACE\t\(f)\t\(n)\t\(s)\t\(w)\t\(wd)\t\(sl)\t\(sy)")
  }
}
