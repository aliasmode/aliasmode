// Last bytes of the short number functions of this system's C library, for fixed inputs. <dir>/<set>.bin: one byte per result
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include <stdlib.h>
static uint64_t s;
static double rnd(void) { s ^= s << 13; s ^= s >> 7; s ^= s << 17; return (double)(s >> 11) * 0x1p-53; }
static float sym(double m) { return (float)((rnd() * 2 - 1) * m); }
static float wide(int lo, int hi) { double m = 1 + rnd(); int e = lo + (int)(rnd() * (hi - lo + 1)); return (float)ldexp(m, e); }
static float swide(int lo, int hi) { float v = wide(lo, hi); return rnd() < 0.5 ? -v : v; }
#ifdef __APPLE__
static float st_s(float x) { struct __float2 r = __sincosf_stret(x); return r.__sinval; }
static float st_c(float x) { struct __float2 r = __sincosf_stret(x); return r.__cosval; }
#else
static float st_s(float x) { static float (*volatile f)(float) = sinf; return f(x); }
static float st_c(float x) { static float (*volatile f)(float) = cosf; return f(x); }
#endif
typedef float (*F1)(float); typedef float (*F2)(float, float);
#ifdef EXACT
#define ONE(n, d) static float n##_(float x) { return (float)d((double)x); } static F1 volatile f##n = n##_;
#define TWO(n, d) static float n##_(float x, float y) { return (float)d((double)x, (double)y); } static F2 volatile f##n = n##_;
#else
#define ONE(n, d) static F1 volatile f##n = n;
#define TWO(n, d) static F2 volatile f##n = n;
#endif
ONE(sinf, sin) ONE(cosf, cos) ONE(tanf, tan) ONE(asinf, asin) ONE(acosf, acos) ONE(atanf, atan) ONE(expf, exp) ONE(logf, log) ONE(log2f, log2) ONE(log10f, log10) ONE(cbrtf, cbrt) ONE(exp2f, exp2) TWO(atan2f, atan2) TWO(hypotf, hypot) TWO(powf, pow)
#ifdef EXACT
static F1 volatile fss = sinf_, fsc = cosf_;
#else
static F1 volatile fss = st_s, fsc = st_c;
#endif
static void run(const char* dir, const char* name, long n, int kind, F1 f, F2 g) {
  char p[512]; snprintf(p, sizeof p, "%s/%s.bin", dir, name); FILE* o = fopen(p, "wb"); s = 88172645463325252ull; unsigned char* b = malloc(n);
  for (long i = 0; i < n; i++) { float x = 0, y = 0;
    switch (kind) { case 0: x = (float)(rnd() * 0.785398); break; case 1: x = sym(6.2831853); break; case 2: x = sym(1.5707963); break; case 3: x = sym(1e4); break; case 4: x = swide(-30, 60); break; case 5: x = sym(1); break; case 6: x = sym(10); break; case 7: x = sym(1); y = sym(1); break; case 8: x = sym(100); y = sym(100); break; case 9: x = sym(20); break; case 11: x = (float)(rnd() * 100); break; case 12: x = wide(-60, 60); break;
      case 20: x = (float)rnd(); y = 1.0f / 3.0f; break; case 21: x = (float)rnd(); y = 2.4f; break; case 22: x = (float)rnd(); y = 1 / 2.4f; break; case 23: x = (float)rnd(); y = 2.19921875f; break; case 24: x = (float)rnd(); y = 1.8f; break; case 25: x = (float)(rnd() * 4); y = sym(3); break; case 26: x = (float)rnd(); y = 1 / 1.8f; break; case 27: x = wide(-20, 20); y = sym(5); break; }
    float r = f ? f(x) : g(x, y); uint32_t u; memcpy(&u, &r, 4); if (r != r) u = 0x7fc00000; b[i] = (unsigned char)u; }
  fwrite(b, 1, n, o); fclose(o); free(b); }
int main(int c, char** v) {
  const char* d = v[1]; long n = c > 2 ? atol(v[2]) : 1000000;
  run(d, "sinf_a", n, 0, fsinf, 0); run(d, "cosf_a", n, 0, fcosf, 0); run(d, "sinf_b", n, 1, fsinf, 0); run(d, "cosf_b", n, 1, fcosf, 0); run(d, "sinf_w", n, 4, fsinf, 0); run(d, "cosf_w", n, 4, fcosf, 0);
  run(d, "ssf_a", n, 0, fss, 0); run(d, "scf_a", n, 0, fsc, 0); run(d, "ssf_b", n, 1, fss, 0); run(d, "scf_b", n, 1, fsc, 0); run(d, "ssf_w", n, 4, fss, 0); run(d, "scf_w", n, 4, fsc, 0);
  run(d, "tanf_a", n, 2, ftanf, 0); run(d, "tanf_b", n, 3, ftanf, 0); run(d, "tanf_w", n, 4, ftanf, 0); run(d, "asinf_a", n, 5, fasinf, 0); run(d, "acosf_a", n, 5, facosf, 0); run(d, "atanf_a", n, 6, fatanf, 0); run(d, "atanf_w", n, 4, fatanf, 0);
  run(d, "atan2f_a", n, 7, 0, fatan2f); run(d, "atan2f_b", n, 8, 0, fatan2f); run(d, "hypotf_a", n, 8, 0, fhypotf); run(d, "expf_a", n, 9, fexpf, 0); run(d, "exp2f_a", n, 9, fexp2f, 0); run(d, "logf_a", n, 11, flogf, 0); run(d, "logf_w", n, 12, flogf, 0); run(d, "log2f_a", n, 11, flog2f, 0); run(d, "log2f_w", n, 12, flog2f, 0); run(d, "log10f_a", n, 11, flog10f, 0); run(d, "cbrtf_a", n, 6, fcbrtf, 0);
  run(d, "powf_third", n, 20, 0, fpowf); run(d, "powf_24", n, 21, 0, fpowf); run(d, "powf_i24", n, 22, 0, fpowf); run(d, "powf_22", n, 23, 0, fpowf); run(d, "powf_18", n, 24, 0, fpowf); run(d, "powf_i18", n, 26, 0, fpowf); run(d, "powf_any", n, 25, 0, fpowf); run(d, "powf_w", n, 27, 0, fpowf);
  printf("done\n"); return 0; }
