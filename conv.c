// The order in which vDSP_conv() adds, seen from outside: only calls and results.
#include <Accelerate/Accelerate.h>
#include <setjmp.h>
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/sysctl.h>

static void Conv(const float* s, const float* f, size_t p, float* d, size_t n) {
  vDSP_conv(s, 1, f + p - 1, -1, d, 1, n, p);
}

static uint64_t seed = 88172645463325252ull;
static uint32_t Next(void) {
  seed ^= seed << 13; seed ^= seed >> 7; seed ^= seed << 17;
  return (uint32_t)(seed >> 32);
}
static float Rand(void) { return (float)((int32_t)Next()) * 0x1p-31f; }

static uint32_t Hash(const void* p, size_t n) {
  uint32_t h = 2166136261u;
  for (size_t i = 0; i < n; i++) h = (h ^ ((const uint8_t*)p)[i]) * 16777619u;
  return h;
}

static void Show(const char* name) {
  int64_t v = 0; size_t n = sizeof v; char s[256]; size_t m = sizeof s;
  if (!strncmp(name, "machdep.cpu.brand", 17) || !strcmp(name, "hw.model")) {
    if (!sysctlbyname(name, s, &m, 0, 0)) printf("%s=%s\n", name, s);
    return;
  }
  if (!sysctlbyname(name, &v, &n, 0, 0)) printf("%s=%lld\n", name, (long long)(n == 4 ? *(int32_t*)&v : v));
  else printf("%s=absent\n", name);
}

static sigjmp_buf jb;
static void Trap(int x) { siglongjmp(jb, x); }

static void Write(const char* dir, const char* name, const void* p, size_t n) {
  char path[512]; snprintf(path, sizeof path, "%s/%s", dir, name);
  FILE* f = fopen(path, "wb"); fwrite(p, 1, n, f); fclose(f);
}

// Which two of three taps meet first: 0 = i and j, 1 = i and k, 2 = j and k,
// 3 = none of the three tests (not a tree), for each result n.
static void Tree(const char* dir, size_t P, size_t N) {
  float* s = malloc((N + P) * 4); float* f = malloc(P * 4); float* d = malloc(N * 4);
  size_t total = P * (P - 1) * (P - 2) / 6;
  uint8_t* t = malloc(total * N);
  for (size_t i = 0; i < N + P; i++) s[i] = 1;
  memset(f, 0, P * 4);
  size_t at = 0;
  for (size_t i = 0; i < P; i++) for (size_t j = i + 1; j < P; j++) for (size_t k = j + 1; k < P; k++, at++) {
    uint8_t* r = t + at * N; memset(r, 3, N);
    // Tap numbers count along the source, so tap q stands at f[P - 1 - q].
    size_t q[3] = {P - 1 - i, P - 1 - j, P - 1 - k};
    static const int pair[3][3] = {{0, 1, 2}, {0, 2, 1}, {1, 2, 0}};
    for (int c = 0; c < 3; c++) {
      f[q[pair[c][0]]] = 0x1p60f; f[q[pair[c][1]]] = -0x1p60f; f[q[pair[c][2]]] = 1;
      Conv(s, f, P, d, N);
      for (size_t n = 0; n < N; n++) if (d[n] == 1 && r[n] == 3) r[n] = c; else if (d[n] == 1) r[n] = 4;
      f[q[0]] = f[q[1]] = f[q[2]] = 0;
    }
  }
  // Groups of results with the same tree.
  int group[1024]; int groups = 0; int first[64];
  for (size_t n = 0; n < N; n++) {
    int g = -1;
    for (int h = 0; h < groups && g < 0; h++) {
      size_t a = 0; while (a < total && t[a * N + n] == t[a * N + first[h]]) a++;
      if (a == total) g = h;
    }
    if (g < 0 && groups < 64) { first[groups] = (int)n; g = groups++; }
    group[n] = g;
  }
  printf("tree P=%zu N=%zu groups=%d first:", P, N, groups);
  for (int h = 0; h < groups; h++) printf(" %d", first[h]);
  size_t odd = 0; for (size_t a = 0; a < total; a++) odd += t[a * N] > 2;
  printf(" odd=%zu/%zu\n  groups:", odd, total);
  for (size_t n = 0; n < N; n++) printf("%d", group[n]);
  printf("\n");
  for (int h = 0; h < groups && h < 6; h++) {
    uint8_t* o = malloc(total); for (size_t a = 0; a < total; a++) o[a] = t[a * N + first[h]];
    char name[64]; snprintf(name, sizeof name, "tree_%zu_%zu_%d.bin", P, N, first[h]);
    Write(dir, name, o, total); free(o);
  }
  free(s); free(f); free(d); free(t);
}

// Is the product of tap p rounded before it is added? 0 = rounded, 1 = not.
// The two taps p and q cancel to the rest of the product when it is fused.
static void Fused(const char* dir, size_t P, size_t N) {
  float* s = calloc(N + P, 4); float* f = calloc(P, 4); float* d = malloc(N * 4);
  uint8_t* m = malloc(P * P);
  for (int n = 0; n < 2; n++) {
    size_t out = n ? N - 1 : 0;
    for (size_t p = 0; p < P; p++) for (size_t q = 0; q < P; q++) {
      m[p * P + q] = 9; if (p == q) continue;
      const float x = 1 + 0x1p-12f; volatile float y = x * x;
      memset(s, 0, (N + P) * 4);
      s[out + p] = x; f[P - 1 - p] = x; s[out + q] = 1; f[P - 1 - q] = -y;
      Conv(s, f, P, d, N);
      m[p * P + q] = d[out] == 0 ? 0 : d[out] == 0x1p-24f ? 1 : 2;
      f[P - 1 - p] = f[P - 1 - q] = 0;
    }
    char name[64]; snprintf(name, sizeof name, "fused_%zu_%zu_%zu.bin", P, N, out);
    Write(dir, name, m, P * P);
  }
  free(s); free(f); free(d); free(m);
}

int main(int c, char** v) {
  const char* dir = v[1];
  setvbuf(stdout, 0, _IOLBF, 0);
  const char* names[] = {"machdep.cpu.brand_string", "hw.model", "kern.hv_vmm_present", "hw.optional.amx_version",
    "hw.optional.arm.FEAT_SME", "hw.optional.arm.FEAT_SME2", "hw.optional.arm.FEAT_BF16", "hw.cpufamily", "hw.optional.avx2_0", "hw.optional.avx512f"};
  for (size_t i = 0; i < sizeof names / sizeof *names; i++) Show(names[i]);
#if defined(__aarch64__)
  signal(SIGILL, Trap); signal(SIGBUS, Trap); signal(SIGSEGV, Trap);
  if (!sigsetjmp(jb, 1)) {
    __asm__ volatile("nop\nnop\nnop\n.word (0x201000 + (17 << 5) + 0)\n.word (0x201000 + (17 << 5) + 1)\n" ::: "memory");
    printf("matrix unit: usable\n");
  } else printf("matrix unit: trap\n");
  signal(SIGILL, SIG_DFL); signal(SIGBUS, SIG_DFL); signal(SIGSEGV, SIG_DFL);
#endif
  // Random numbers: the inputs come from the same generator everywhere.
  static const size_t sizes[][2] = {{128, 128}, {128, 256}, {128, 64}, {128, 512}, {64, 128}, {32, 128}, {16, 128}, {8, 128}, {128, 480}, {128, 1}, {128, 4}, {128, 16}, {128, 32}};
  FILE* all = 0; char path[512]; snprintf(path, sizeof path, "%s/random.bin", dir); all = fopen(path, "wb");
  for (size_t z = 0; z < sizeof sizes / sizeof *sizes; z++) {
    size_t P = sizes[z][0], N = sizes[z][1];
    float* s = malloc((N + P) * 4); float* f = malloc(P * 4); float* d = malloc(N * 4);
    seed = 88172645463325252ull;
    uint32_t h = 0;
    for (int r = 0; r < 200; r++) {
      for (size_t i = 0; i < N + P; i++) s[i] = Rand();
      for (size_t i = 0; i < P; i++) f[i] = Rand();
      Conv(s, f, P, d, N);
      h = h * 31 + Hash(d, N * 4);
      if (r < 20) fwrite(d, 4, N, all);
    }
    printf("random P=%zu N=%zu %08x\n", P, N, h);
    // Another place in memory must not change the result.
    char* raw = malloc((N + P) * 4 + 256), *rf = malloc(P * 4 + 256), *rd = malloc(N * 4 + 256); int bad = 0;
    for (int o = 0; o < 64; o++) {
      float* s2 = (float*)(raw + 4 * (o % 16)), *f2 = (float*)(rf + 4 * ((o / 4) % 16)), *d2 = (float*)(rd + 4 * ((o * 7) % 16));
      memcpy(s2, s, (N + P) * 4); memcpy(f2, f, P * 4); Conv(s2, f2, P, d2, N);
      bad += memcmp(d2, d, N * 4) != 0;
    }
    printf("  other places in memory: %d of 64 differ\n", bad);
    free(s); free(f); free(d); free(raw); free(rf); free(rd);
  }
  fclose(all);
  Tree(dir, 16, 128); Tree(dir, 32, 128); Tree(dir, 64, 128);
  Tree(dir, 128, 128);
  Tree(dir, 128, 256);
  Fused(dir, 128, 128); Fused(dir, 128, 256);
  return 0;
}
