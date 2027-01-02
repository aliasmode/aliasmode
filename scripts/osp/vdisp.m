// vdisp <pixels wide> <pixels high> <pixels per inch> <hiDPI 0|1> [main 1, or 0 = right of the main one] [transfer function number]: adds a virtual display to this Mac, makes it
// the main one and keeps it until the program ends. The interfaces are those of Chrome's own test helper
// ui/display/mac/test/virtual_display_util_mac.mm.
#import <Cocoa/Cocoa.h>

@interface VDescriptor : NSObject
@property(nonatomic) unsigned int vendorID;
@property(nonatomic) unsigned int productID;
@property(nonatomic) unsigned int serialNum;
@property(strong, nonatomic) NSString* name;
@property(nonatomic) struct CGSize sizeInMillimeters;
@property(nonatomic) unsigned int maxPixelsWide;
@property(nonatomic) unsigned int maxPixelsHigh;
@property(nonatomic) struct CGPoint redPrimary;
@property(nonatomic) struct CGPoint greenPrimary;
@property(nonatomic) struct CGPoint bluePrimary;
@property(nonatomic) struct CGPoint whitePoint;
@property(strong, nonatomic) id queue;
@property(nonatomic) unsigned int serialNumber;
@end
@interface VMode : NSObject
- (id)initWithWidth:(unsigned int)w height:(unsigned int)h refreshRate:(double)r;
- (id)initWithWidth:(unsigned int)w height:(unsigned int)h refreshRate:(double)r transferFunction:(unsigned int)f;
@end
@interface VSettings : NSObject
@property(strong, nonatomic) NSArray* modes;
@property(nonatomic) unsigned int hiDPI;
@property(nonatomic) unsigned int rotation;
@end
@interface VDisplay : NSObject
@property(readonly, nonatomic) unsigned int displayID;
- (BOOL)applySettings:(id)settings;
- (id)initWithDescriptor:(id)descriptor;
@end

static void Say(NSString* format, ...) {
  va_list a;
  va_start(a, format);
  NSString* s = [[NSString alloc] initWithFormat:format arguments:a];
  va_end(a);
  printf("%s\n", s.UTF8String);
  fflush(stdout);
}

static void Turn(double seconds) {
  NSDate* end = [NSDate dateWithTimeIntervalSinceNow:seconds];
  while (end.timeIntervalSinceNow > 0) {
    NSEvent* e = [NSApp nextEventMatchingMask:NSEventMaskAny untilDate:end inMode:NSDefaultRunLoopMode dequeue:YES];
    if (e) [NSApp sendEvent:e];
  }
}

static void Screens(const char* when) {
  Say(@"-- screens %s", when);
  for (NSScreen* s in NSScreen.screens) {
    CGDirectDisplayID id = [s.deviceDescription[@"NSScreenNumber"] unsignedIntValue];
    CGDisplayModeRef m = CGDisplayCopyDisplayMode(id);
    Say(@"display %u model %x vendor %x main %d frame %@ visible %@ scale %.2f pixels %zux%zu refresh %.1f hdr now %.2f possible %.2f depth %d space %@", id, CGDisplayModelNumber(id),
        CGDisplayVendorNumber(id), CGDisplayIsMain(id), NSStringFromRect(s.frame), NSStringFromRect(s.visibleFrame), s.backingScaleFactor, m ? CGDisplayModeGetPixelWidth(m) : 0,
        m ? CGDisplayModeGetPixelHeight(m) : 0, m ? CGDisplayModeGetRefreshRate(m) : 0, s.maximumExtendedDynamicRangeColorComponentValue,
        s.maximumPotentialExtendedDynamicRangeColorComponentValue, (int)NSBitsPerSampleFromDepth(s.depth), s.colorSpace.localizedName);
    if (m) CGDisplayModeRelease(m);
  }
}

int main(int argc, const char** argv) {
  @autoreleasepool {
    [NSApplication sharedApplication];
    unsigned w = argc > 1 ? atoi(argv[1]) : 3024, h = argc > 2 ? atoi(argv[2]) : 1964;
    double ppi = argc > 3 ? atof(argv[3]) : 254;
    BOOL hi = argc > 4 ? atoi(argv[4]) : 1;
    BOOL front = argc > 5 ? atoi(argv[5]) : 1;
    Screens("before");
    CGDirectDisplayID old = CGMainDisplayID();
    CGRect was = CGDisplayBounds(old);
    Class D = NSClassFromString(@"CGVirtualDisplayDescriptor"), M = NSClassFromString(@"CGVirtualDisplayMode"), S = NSClassFromString(@"CGVirtualDisplaySettings"),
          V = NSClassFromString(@"CGVirtualDisplay");
    if (!D || !M || !S || !V) {
      Say(@"failed: no classes");
      return 1;
    }
    VDescriptor* d = [[D alloc] init];
    d.queue = dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0);
    d.name = @"Test display";
    d.whitePoint = CGPointMake(0.3125, 0.3291);
    d.bluePrimary = CGPointMake(0.1494, 0.0557);
    d.greenPrimary = CGPointMake(0.2559, 0.6983);
    d.redPrimary = CGPointMake(0.6797, 0.3203);
    d.maxPixelsWide = w;
    d.maxPixelsHigh = h;
    d.sizeInMillimeters = CGSizeMake(25.4 * w / ppi, 25.4 * h / ppi);
    d.serialNum = 7;
    d.productID = 0;
    d.vendorID = 505;
    d.serialNumber = 7;
    VDisplay* v = [[V alloc] initWithDescriptor:d];
    if (!v) {
      Say(@"failed: no display");
      return 1;
    }
    VSettings* s = [[S alloc] init];
    s.hiDPI = hi;
    s.rotation = 0;
    int f = argc > 6 ? atoi(argv[6]) : -1;
    s.modes = @[ f < 0 ? [[M alloc] initWithWidth:hi ? w / 2 : w height:hi ? h / 2 : h refreshRate:60]
                       : [[M alloc] initWithWidth:hi ? w / 2 : w height:hi ? h / 2 : h refreshRate:60 transferFunction:f] ];
    BOOL applied = [v applySettings:s];
    Say(@"display %u made, settings %d", v.displayID, applied);
    Turn(2);
    Screens("after the display came");

    // The mode with all pixels at the wanted scale
    NSDictionary* all = @{(__bridge NSString*)kCGDisplayShowDuplicateLowResolutionModes : @YES};
    CFArrayRef modes = CGDisplayCopyAllDisplayModes(v.displayID, (__bridge CFDictionaryRef)all);
    CGDisplayModeRef want = NULL;
    for (CFIndex i = 0; modes && i < CFArrayGetCount(modes); i++) {
      CGDisplayModeRef m = (CGDisplayModeRef)CFArrayGetValueAtIndex(modes, i);
      Say(@"mode %zux%zu pixels %zux%zu at %.1f", CGDisplayModeGetWidth(m), CGDisplayModeGetHeight(m), CGDisplayModeGetPixelWidth(m), CGDisplayModeGetPixelHeight(m), CGDisplayModeGetRefreshRate(m));
      if (CGDisplayModeGetPixelWidth(m) == w && CGDisplayModeGetWidth(m) == (hi ? w / 2 : w)) want = m;
    }
    if (want) Say(@"mode set: %d", CGDisplaySetDisplayMode(v.displayID, want, NULL));
    if (front && old != v.displayID) {
      CGDisplayConfigRef c;
      CGError a = CGBeginDisplayConfiguration(&c), b = CGConfigureDisplayOrigin(c, v.displayID, 0, 0), e = CGConfigureDisplayOrigin(c, old, hi ? w / 2 : w, 0);
      Say(@"main: %d %d %d %d (the old one was %@)", a, b, e, CGCompleteDisplayConfiguration(c, kCGConfigureForSession), NSStringFromRect(NSRectFromCGRect(was)));
    }
    if (!front) {
      CGDisplayConfigRef c;
      CGError a = CGBeginDisplayConfiguration(&c), b = CGConfigureDisplayOrigin(c, v.displayID, was.size.width, 0);
      Say(@"beside the main one: %d %d %d", a, b, CGCompleteDisplayConfiguration(c, kCGConfigureForSession));
    }
    Turn(3);
    Screens("at last");
    Say(@"extended range possible %.2f", NSScreen.screens.firstObject.maximumPotentialExtendedDynamicRangeColorComponentValue);
    NSScreen* mine = front ? NSScreen.screens.firstObject : NSScreen.screens.lastObject;
    BOOL ok = [mine.deviceDescription[@"NSScreenNumber"] unsignedIntValue] == v.displayID && mine.backingScaleFactor == (hi ? 2 : 1);
    Say(ok ? @"ready" : @"failed: the display is not at the wanted place and scale");
    for (;;) Turn(3600);
  }
}
