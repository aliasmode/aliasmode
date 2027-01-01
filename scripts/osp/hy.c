// Which languages a Mac hyphenates, by CFStringIsHyphenationAvailableForLocale().
#include <CoreFoundation/CoreFoundation.h>
#include <stdio.h>
int main(int n, char** a) {
  for (int i = 1; i < n; i++) {
    CFStringRef s = CFStringCreateWithCString(NULL, a[i], kCFStringEncodingUTF8);
    CFLocaleRef l = CFLocaleCreate(NULL, s);
    if (CFStringIsHyphenationAvailableForLocale(l)) printf("%s ", a[i]);
  }
  printf("\n");
  return 0;
}
