// Writes the sections of the mathematics library that this process has loaded.
#include <dlfcn.h>
#include <mach-o/getsect.h>
#include <mach-o/loader.h>
#include <math.h>
#include <stdio.h>
int main(void) {
  Dl_info i; double (*volatile f)(double) = sin; if (!dladdr((void*)f, &i)) return 1;
  const struct mach_header_64* m = i.dli_fbase; printf("%s sin at +0x%lx\n", i.dli_fname, (long)((char*)(void*)f - (char*)m));
  const char* n[] = {"__text", "__const", "__literal8", "__literal16", "__literal4"};
  for (int k = 0; k < 5; k++) { unsigned long s = 0; unsigned char* p = getsectiondata(m, "__TEXT", n[k], &s); if (!p) { printf("%s none\n", n[k]); continue; }
    char q[64]; snprintf(q, sizeof q, "out/%s.raw", n[k]); FILE* o = fopen(q, "wb"); fwrite(p, 1, s, o); fclose(o); printf("%s +0x%lx %lu\n", n[k], (long)(p - (unsigned char*)m), s); }
}
