// how often does this system's sin, cos, tan, pow differ from the correctly rounded value?
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
double cr_sin(double); double cr_cos(double); double cr_tan(double); double cr_pow(double, double);
static uint64_t s = 88172645463325252ull;
static double rnd(void) { s ^= s << 13; s ^= s >> 7; s ^= s << 17; return (double)(s >> 11) * 0x1p-53; }
static const char* set; static long n[4], bad[4], shown[4]; static uint64_t hash = 1469598103934665603ull;
static double (*volatile f1[3])(double) = {sin, cos, tan}; static double (*volatile f2)(double, double) = pow;
static double (*const c1[3])(double) = {cr_sin, cr_cos, cr_tan}; static const char* name[4] = {"sin", "cos", "tan", "pow"};
static void out(int i, double x, double y, double a, double b) {
  n[i]++; uint64_t u; memcpy(&u, &a, 8); hash = (hash ^ u) * 1099511628211ull;
  if (memcmp(&a, &b, 8) && !(a != a && b != b)) { bad[i]++; if (shown[i]++ < 12) printf("  %s %a %a = %a cr %a\n", name[i], x, y, a, b); }
}
static void t1(double x) { for (int i = 0; i < 3; i++) out(i, x, 0, f1[i](x), c1[i](x)); }
static void t2(double x, double y) { out(3, x, y, f2(x, y), cr_pow(x, y)); }
static void end(void) { printf("%s:", set); for (int i = 0; i < 4; i++) { printf(" %s %ld of %ld", name[i], bad[i], n[i]); n[i] = bad[i] = shown[i] = 0; } printf(" hash %016llx\n", (unsigned long long)hash); }
int main(void) {
  set = "lab sweep"; for (int i = 0; i < 600; i++) { double x = i * 0.37 - 100; t1(x); t2(fabs(x), 1.3); } end();
  set = "lab bits"; for (int i = 1; i <= 2000; i++) { double x = i * 0.0123456789; t1(x); t2(x, 7.3); } for (int j = 1; j <= 3000; j++) { double y = j * 0.000317 + 0.0001; t1(y); t2(y, 7.3); } end();
  set = "small"; for (int i = 0; i < 1000000; i++) { t1((rnd() - 0.5) * 6.3); t2(rnd() * 10, rnd() * 10 - 5); } end();
  set = "middle"; for (int i = 0; i < 1000000; i++) { t1((rnd() - 0.5) * 2000); t2(exp(rnd() * 40 - 20), rnd() * 60 - 30); } end();
  set = "large"; for (int i = 0; i < 1000000; i++) { t1(ldexp(rnd() - 0.5, (int)(rnd() * 1000))); t2(1 + (rnd() - 0.5) * 1e-3, (rnd() - 0.5) * 1e6); } end();
  set = "tiny"; for (int i = 0; i < 300000; i++) { t1(ldexp(rnd() - 0.5, -(int)(rnd() * 60))); t2(ldexp(rnd(), (int)(rnd() * 600) - 300), rnd() * 3 - 1.5); } end();
}
