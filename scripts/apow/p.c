// p.c: hash of pow() over many inputs, and a sample file; the same inputs everywhere
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
static uint64_t s = 88172645463325252ull;
static uint64_t r64(void) { s ^= s << 13; s ^= s >> 7; s ^= s << 17; return s; }
static double d(uint64_t b) { double x; memcpy(&x, &b, 8); return x; }
static uint64_t u(double x) { uint64_t b; memcpy(&b, &x, 8); return b; }
int main(int c, char** v) {
  FILE* f = c > 1 ? fopen(v[1], "wb") : 0; uint64_t h = 1469598103934665603ull;
  for (int k = 0; k < 6; k++) { uint64_t g = 1469598103934665603ull;
    for (int i = 0; i < 2000000; i++) { double x, y; uint64_t a = r64(), b = r64();
      switch (k) { case 0: x = d((a & 0xfffffffffffffull) | 0x3ff0000000000000ull); y = d((b & 0xfffffffffffffull) | 0x3ff0000000000000ull); break;
        case 1: x = (a >> 11) * 0x1p-53 * 100; y = (b >> 11) * 0x1p-53 * 8 - 4; break;
        case 2: x = d((a & 0x3fffffffffffffffull)); if (x == 0) x = 1; y = ((b >> 11) * 0x1p-53 * 2 - 1) * 600 / (fabs(log2(x)) + 1e-3); break;
        case 3: x = 1 + ((a >> 11) * 0x1p-53 - .5) * 0x1p-6; y = ((b >> 11) * 0x1p-53 - .5) * 20000; break;
        case 4: x = (double)(a % 1000); y = (double)((int)(b % 61) - 30) / 4; break;
        default: x = (a >> 11) * 0x1p-53; y = 7.3; }
      double z = pow(x, y); uint64_t q = u(z); g = (g ^ q) * 1099511628211ull; if (f && i < 60000) { double t[3] = {x, y, z}; fwrite(t, 8, 3, f); } }
    printf("kind %d %016llx\n", k, (unsigned long long)g); h = (h ^ g) * 1099511628211ull; }
  printf("all %016llx\n", (unsigned long long)h); if (f) fclose(f);
  if (c > 2 && (f = fopen(v[2], "wb"))) { for (int i = 0; i < 3000; i++) { volatile double t = (i + 1) * 0.000317; double z = pow(t + 0.0001, 7.3); fwrite(&z, 8, 1, f); } fclose(f); }
  return 0; }
