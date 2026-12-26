// v <out>: what Apple's vDSP functions give for known numbers. Inputs come from a small generator, so that they can be made again.
#include <Accelerate/Accelerate.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
static uint32_t s = 1; static float r(void) { s = s * 1664525u + 1013904223u; return (float)(int32_t)s / 2147483648.0f; }
static float *arr(size_t n) { float *p; posix_memalign((void **)&p, 64, (n + 16) * 4); for (size_t i = 0; i < n; i++) p[i] = r(); return p; }
int main(int c, char **v) {
  FILE *f = fopen(v[1], "wb"); static const int P[] = {1, 2, 3, 4, 5, 7, 8, 9, 15, 16, 17, 31, 32, 33, 47, 64, 65, 100, 127, 128, 129, 200, 256, 257, 512, 1024}, N[] = {1, 2, 3, 4, 5, 7, 8, 9, 15, 16, 17, 31, 32, 33, 64, 128, 256, 512};
  for (int i = 0; i < 26; i++) for (int j = 0; j < 18; j++) for (int off = 0; off < 2; off++) {
    int p = P[i], n = N[j]; s = 1000003u * p + 1009u * n + off; float *a = arr(n + p + 4), *k = arr(p), *d = arr(n); vDSP_conv(a + off, 1, k + p - 1, -1, d, 1, n, p); int32_t h[4] = {1, p, n, off}; fwrite(h, 4, 4, f); fwrite(d, 4, n, f); free(a); free(k); free(d); }
  static const int M[] = {1, 2, 3, 4, 5, 7, 8, 9, 15, 16, 17, 31, 32, 33, 48, 63, 64, 65, 96, 100, 127, 128, 129, 255, 256, 257, 512, 1000, 1024, 4096, 20000, 44100, 100001};
  for (int i = 0; i < 33; i++) for (int off = 0; off < 4; off++) { int n = M[i]; s = 77u * n + off; float *a = arr(n + 4), x = 0; vDSP_svesq(a + off, 1, &x, n); int32_t h[4] = {2, n, 1, off}; fwrite(h, 4, 4, f); fwrite(&x, 4, 1, f); free(a); }
  static const int Q[] = {1, 3, 4, 7, 16, 31, 128, 131};
  for (int i = 0; i < 8; i++) { int n = Q[i]; s = 99u * n; float *a = arr(n), *d = arr(n), k = r(); vDSP_vsma(a, 1, &k, d, 1, d, 1, n); int32_t h[4] = {3, n, n, 0}; fwrite(h, 4, 4, f); fwrite(d, 4, n, f); free(a); free(d); }
  for (int i = 0; i < 8; i++) { int n = Q[i]; s = 55u * n; float *a = arr(n), *b = arr(n), *d = arr(n), *e = arr(n), *x = arr(n), *y = arr(n); DSPSplitComplex A = {a, b}, B = {d, e}, C = {x, y}; vDSP_zvmul(&A, 1, &B, 1, &C, 1, n, 1); int32_t h[4] = {4, n, n * 2, 0}; fwrite(h, 4, 4, f); fwrite(x, 4, n, f); fwrite(y, 4, n, f); free(a); free(b); free(d); free(e); free(x); free(y); }
  fclose(f); printf("ok\n"); return 0;
}
