// l10 <part> <parts>: compares this system's log10f with two formulas for every positive float
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
static float F32(uint32_t b) { float f; memcpy(&f, &b, 4); return f; }
static uint32_t U32(float f) { uint32_t b; memcpy(&b, &f, 4); return b; }
static float lead[129], tail[129], inv[129];
static uint32_t cut(double d) { float f = (float)d; uint32_t b = U32(f); return (double)f > d ? b - 1 : b; }
static void tables(void) {
  for (int i = 0; i < 129; i++) {
    double l = log10(1.0 + i / 128.0);
    lead[i] = i ? F32(cut(l) & 0xFFFFC000u) : 0; tail[i] = i ? F32(cut(l - lead[i])) : 0; inv[i] = (float)(256.0 / (128 + i));
  }
}
static float ucrt(float x) {
  uint32_t b = U32(x), m = b & 0x7FFFFF; float e;
  if (b >> 23) e = (float)((int)(b >> 23) - 127);
  else { uint32_t n = U32(F32(m | 0x3F800000) - 1.0f); e = (float)((int)(n >> 23) - 253); m = n & 0x7FFFFF; x = F32(m); }
  const float d = x - 1.0f;
  if (fabsf(d) < 0.0625f) {
    float u = d / (2.0f + d); const float c = d * u; u += u; const float v = u * u;
    float p = fmaf(fmaf(v, F32(0x3C4CCCCD), F32(0x3DAAAAAB)), u * v, -c);
    const float hi = F32(U32(d) & 0xFFFF0000u); p += d - hi;
    return fmaf(p, F32(0x3A37B152), hi * F32(0x3A37B152)) + p * 0.43359375f + hi * 0.43359375f;
  }
  const uint32_t i = (m >> 16) + ((m >> 15) & 1);
  const float r = (F32((i << 16) | 0x3F000000) - F32(m | 0x3F000000)) * inv[i];
  const float s = fmaf(fmaf(F32(0x3EAAAAAB), r, 0.5f), r * r, r) * F32(0x3EDE5BD9);
  return fmaf(F32(0x3E9A0000), e, lead[i]) + (fmaf(F32(0x39826A13), e, -s) + tail[i]);
}
int main(int c, char** v) {
  tables(); const uint32_t k = atoi(v[1]), n = atoi(v[2]);
  const uint64_t all = 0x7F800000ull; uint32_t from = (uint32_t)(all * k / n), to = (uint32_t)(all * (k + 1) / n);
  uint64_t du = 0, dr = 0, h = 14695981039346656037ull, dun = 0; uint32_t fu[4] = {0}, fr[4] = {0}; volatile float sink = 0;
  for (uint32_t b = from ? from : 1; b < to; b++) {
    const float x = F32(b), t = log10f(x); const uint32_t q = U32(t);
    if (U32(ucrt(x)) != q) { if (du < 4) fu[du] = b; du++; if (b >= 0x00800000) dun++; }
    if (U32((float)log10((double)x)) != q) { if (dr < 4) fr[dr] = b; dr++; }
    h = (h ^ q) * 1099511628211ull;
  }
  (void)sink;
  printf("%u/%u  not the Windows formula %llu (normal numbers %llu) first %08x %08x  not rounded log10 %llu first %08x %08x %08x  hash %016llx\n", k, n, (unsigned long long)du, (unsigned long long)dun, fu[0], fu[1], (unsigned long long)dr, fr[0], fr[1], fr[2], (unsigned long long)h);
  return 0;
}
