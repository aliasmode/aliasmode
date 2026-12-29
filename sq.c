// The order in which vDSP_svesq() adds, seen from outside: only calls and results.
#include <Accelerate/Accelerate.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
static uint64_t seed;
static uint32_t Next(void) { seed ^= seed << 13; seed ^= seed >> 7; seed ^= seed << 17; return (uint32_t)(seed >> 32); }
static float Rand(void) { return (float)((int32_t)Next()) * 0x1p-31f; }
static float Sq(const float* a, size_t n) { float r = -7; vDSP_svesq(a, 1, &r, n); return r; }
int main(int c, char** v) {
  char path[512];
  // Which two of three numbers meet first: 0 = i and j, 1 = i and k, 2 = j and k, 3 = none, 4 = more than one.
  snprintf(path, sizeof path, "%s/sqtree.bin", v[1]); FILE* f = fopen(path, "wb");
  snprintf(path, sizeof path, "%s/sqfused.bin", v[1]); FILE* g = fopen(path, "wb");
  for (int n = 1; n <= 72; n++) {
    float a[80] = {0};
    for (int i = 0; i < n; i++) for (int j = i + 1; j < n; j++) for (int k = j + 1; k < n; k++) {
      int r = 3; const int big[3] = {k, j, i}, x[3] = {i, i, j}, y[3] = {j, k, k};
      for (int t = 0; t < 3; t++) {
        a[big[t]] = 1; a[x[t]] = a[y[t]] = 0x1p-12f;
        if (Sq(a, n) == 1 + 0x1p-23f) r = r == 3 ? t : 4;
        a[i] = a[j] = a[k] = 0;
      }
      fputc(r, f);
    }
    // Is the square of p rounded before it meets q?
    for (int p = 0; p < n; p++) for (int q = 0; q < n; q++) {
      if (p == q) { fputc(9, g); continue; }
      a[p] = 1 + 0x1p-12f; a[q] = 0x1p-12f; float r = Sq(a, n);
      fputc(r == 1 + 0x1p-11f + 0x1p-23f ? 1 : r == 1 + 0x1p-11f ? 0 : 2, g); a[p] = a[q] = 0;
    }
  }
  fclose(f); fclose(g);
  snprintf(path, sizeof path, "%s/sqrandom.bin", v[1]); f = fopen(path, "wb");
  static float a[70000]; seed = 88172645463325252ull;
  for (int n = 1; n <= 600; n++) for (int r = 0; r < 8; r++) { for (int i = 0; i < n; i++) a[i] = Rand(); float s = Sq(a, n); fwrite(&s, 4, 1, f); }
  static const int more[] = {1000, 1024, 4095, 4096, 4097, 22050, 44100, 44101, 48000, 65536, 69999};
  for (int m = 0; m < 11; m++) for (int r = 0; r < 8; r++) { for (int i = 0; i < more[m]; i++) a[i] = Rand(); float s = Sq(a, more[m]); fwrite(&s, 4, 1, f); }
  fclose(f);
  // Another place in memory must not change the result.
  int bad = 0; for (int o = 0; o < 64; o++) for (int n = 1; n < 200; n++) { static float b[400], d[400]; for (int i = 0; i < n; i++) b[i] = d[i + o] = Rand(); float s = Sq(b, n), t = Sq(d + o, n); bad += memcmp(&s, &t, 4) != 0; }
  printf("other places in memory: %d differ\n", bad);
  return 0;
}
