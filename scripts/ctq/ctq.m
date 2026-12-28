// ctq.m: asks Core Text for the advances and outlines of letters of a (variable) font. One question per line: file <TAB> axes <TAB> size <TAB> letters
#import <CoreText/CoreText.h>
#import <Foundation/Foundation.h>

static void element(void* info, const CGPathElement* e) {
  NSMutableString* s = (__bridge NSMutableString*)info;
  static const int counts[] = {1, 1, 2, 3, 0};
  [s appendFormat:@"%c", "MLQCZ"[e->type]];
  for (int i = 0; i < counts[e->type]; ++i) [s appendFormat:@"%.12g,%.12g ", e->points[i].x, e->points[i].y];
}

int main(int argc, char** argv) {
  @autoreleasepool {
    NSString* folder = @(argv[2]);
    NSString* all = [NSString stringWithContentsOfFile:@(argv[1]) encoding:NSUTF8StringEncoding error:nil];
    FILE* out = fopen(argv[3], "w");
    for (NSString* line in [all componentsSeparatedByString:@"\n"]) {
      NSArray* f = [line componentsSeparatedByString:@"\t"];
      if (f.count < 4) continue;
      @autoreleasepool {
        NSData* data = [NSData dataWithContentsOfFile:[folder stringByAppendingPathComponent:f[0]]];
        CTFontDescriptorRef base = data ? CTFontManagerCreateFontDescriptorFromData((__bridge CFDataRef)data) : NULL;
        if (!base) { fprintf(out, "{\"q\":\"%s\",\"error\":1}\n", line.UTF8String); continue; }
        NSMutableDictionary* places = [NSMutableDictionary dictionary];
        for (NSString* one in [f[1] componentsSeparatedByString:@";"]) {
          NSArray* p = [one componentsSeparatedByString:@"="];
          if (p.count != 2) continue;
          const char* t = [p[0] UTF8String];
          places[@(((UInt32)t[0] << 24) | (t[1] << 16) | (t[2] << 8) | t[3])] = @([p[1] doubleValue]);
        }
        NSMutableDictionary* attributes = [NSMutableDictionary dictionary];
        if (places.count) attributes[(id)kCTFontVariationAttribute] = places;
        attributes[@"NSCTFontOpticalSizeAttribute"] = @"none";
        CTFontDescriptorRef desc = CTFontDescriptorCreateCopyWithAttributes(base, (__bridge CFDictionaryRef)attributes);
        CTFontRef font = CTFontCreateWithFontDescriptor(desc, [f[2] doubleValue], NULL);
        NSString* letters = f[3];
        NSUInteger n = letters.length;
        UniChar chars[256]; CGGlyph glyphs[256]; CGSize adv[256]; int units[256]; CGRect rect[256], box[256];
        [letters getCharacters:chars range:NSMakeRange(0, n)];
        CTFontGetGlyphsForCharacters(font, chars, glyphs, n);
        CTFontGetAdvancesForGlyphs(font, kCTFontOrientationHorizontal, glyphs, adv, n);
        CGFontRef cg = CTFontCopyGraphicsFont(font, NULL);
        CGFontGetGlyphAdvances(cg, glyphs, n, units);
        fprintf(out, "{\"file\":\"%s\",\"axes\":\"%s\",\"size\":%s,\"upem\":%u,\"mono\":%d,\"gid\":[", [f[0] UTF8String], [f[1] UTF8String], [f[2] UTF8String], CTFontGetUnitsPerEm(font), !!(CTFontGetSymbolicTraits(font) & kCTFontTraitMonoSpace));
        for (NSUInteger i = 0; i < n; ++i) fprintf(out, "%s%d", i ? "," : "", glyphs[i]);
        fprintf(out, "],\"adv\":[");
        for (NSUInteger i = 0; i < n; ++i) fprintf(out, "%s%.17g", i ? "," : "", adv[i].width);
        fprintf(out, "],\"cg\":[");
        for (NSUInteger i = 0; i < n; ++i) fprintf(out, "%s%d", i ? "," : "", units[i]);
        CTFontGetBoundingRectsForGlyphs(font, kCTFontOrientationHorizontal, glyphs, rect, n);
        CGFontGetGlyphBBoxes(cg, glyphs, n, box);
        fprintf(out, "],\"rect\":[");
        for (NSUInteger i = 0; i < n; ++i) fprintf(out, "%s[%.12g,%.12g,%.12g,%.12g]", i ? "," : "", rect[i].origin.x, rect[i].origin.y, rect[i].size.width, rect[i].size.height);
        fprintf(out, "],\"box\":[");
        for (NSUInteger i = 0; i < n; ++i) fprintf(out, "%s[%.12g,%.12g,%.12g,%.12g]", i ? "," : "", box[i].origin.x, box[i].origin.y, box[i].size.width, box[i].size.height);
        fprintf(out, "],\"path\":[");
        for (NSUInteger i = 0; i < n; ++i) {
          NSMutableString* s = [NSMutableString string];
          CGPathRef path = CTFontCreatePathForGlyph(font, glyphs[i], NULL);
          if (path) { CGPathApply(path, (__bridge void*)s, element); CGPathRelease(path); }
          fprintf(out, "%s\"%s\"", i ? "," : "", s.UTF8String);
        }
        fprintf(out, "]}\n");
        CGFontRelease(cg); CFRelease(font); CFRelease(desc); CFRelease(base);
      }
    }
    fclose(out);
  }
  return 0;
}
