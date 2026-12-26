// casc <characters file> <implicit | volatile:<languages> | list:<languages>> : the font CoreText picks for each character that a font does not have
#import <CoreText/CoreText.h>
#import <Foundation/Foundation.h>
#include <mach/mach_time.h>
static CTFontRef Copy(CTFontRef font, NSArray* languages) {
  NSArray* list = CFBridgingRelease(CTFontCopyDefaultCascadeListForLanguages(font, (__bridge CFArrayRef)languages));
  if (!list) return NULL;
  CTFontDescriptorRef d = CTFontDescriptorCreateWithAttributes((__bridge CFDictionaryRef) @{(__bridge NSString*)kCTFontCascadeListAttribute : list});
  CTFontRef copy = CTFontCreateCopyWithAttributes(font, 16, NULL, d);
  CFRelease(d);
  return copy;
}
int main(int argc, char** argv) {
  @autoreleasepool {
    NSString* mode = @(argv[2]);
    NSString* rest = [mode containsString:@":"] ? [mode substringFromIndex:[mode rangeOfString:@":"].location + 1] : nil;
    NSArray* languages = [rest componentsSeparatedByString:@","];
    BOOL list = [mode hasPrefix:@"list:"];
    if ([mode hasPrefix:@"volatile:"]) {
      NSUserDefaults* defaults = [NSUserDefaults standardUserDefaults];
      NSMutableDictionary* domain = [[defaults volatileDomainForName:NSArgumentDomain] mutableCopy] ?: [NSMutableDictionary dictionary];
      domain[@"AppleLanguages"] = languages;
      [defaults setVolatileDomain:domain forName:NSArgumentDomain];
    }
    NSArray* seen = CFBridgingRelease(CFLocaleCopyPreferredLanguages());
    NSMutableArray* characters = [NSMutableArray array];
    for (NSString* line in [[NSString stringWithContentsOfFile:@(argv[1]) encoding:NSUTF8StringEncoding error:nil] componentsSeparatedByString:@"\n"])
      if (line.length) [characters addObject:@(strtoul(line.UTF8String, NULL, 16))];
    fprintf(stderr, "mode %s: languages %s, locale %s, %d characters\n", argv[2], [[seen componentsJoinedByString:@","] UTF8String], [[[NSLocale currentLocale] localeIdentifier] UTF8String], (int)characters.count);
    for (NSString* base in @[ @"Times", @"Helvetica", @"Menlo", @".AppleSystemUIFont", @"Hiragino Sans" ]) {
      CTFontRef font = [base hasPrefix:@"."] ? CTFontCreateUIFontForLanguage(kCTFontUIFontSystem, 16, NULL) : CTFontCreateWithName((__bridge CFStringRef)base, 16, NULL);
      int count = 0; uint64_t from = mach_absolute_time();
      for (NSNumber* number in characters) {
        uint32_t c = number.unsignedIntValue;
        UniChar u[2]; CFIndex n = c > 0xFFFF ? 2 : 1;
        if (n == 1) u[0] = c; else { u[0] = 0xD800 + ((c - 0x10000) >> 10); u[1] = 0xDC00 + ((c - 0x10000) & 0x3FF); }
        CGGlyph g[2]; if (CTFontGetGlyphsForCharacters(font, u, g, n)) continue;
        CFStringRef s = CFStringCreateWithCharacters(NULL, u, n);
        CTFontRef used = list ? Copy(font, languages) : (CTFontRef)CFRetain(font);
        CTFontRef found = CTFontCreateForString(used, s, CFRangeMake(0, n));
        NSString* name = CFBridgingRelease(CTFontCopyPostScriptName(found));
        printf("%s %x %s\n", [base UTF8String] + 0, (unsigned)c, [name UTF8String]); count++;
        CFRelease(found); CFRelease(used); CFRelease(s);
      }
      mach_timebase_info_data_t t; mach_timebase_info(&t);
      fprintf(stderr, "    %s: %d characters, %.1f us each\n", [base UTF8String], count, (mach_absolute_time() - from) * t.numer / t.denom / 1000.0 / count);
    }
  }
}
