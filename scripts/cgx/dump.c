// Writes the sections of the named libraries of this computer, as they stand in memory, and the names of their own functions
#include <dlfcn.h>
#include <mach-o/dyld.h>
#include <mach-o/loader.h>
#include <mach-o/nlist.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <fcntl.h>
extern const void* _dyld_get_shared_cache_range(size_t* length);
static const uint8_t* sym; static size_t symsize;
static void names(const char* out, const char* base, const struct mach_header_64* mh, intptr_t slide) {
  if (!sym) return;
  size_t len = 0; uint64_t cache = (uint64_t)_dyld_get_shared_cache_range(&len);
  uint64_t off = *(uint64_t*)(sym + 0x48), size = *(uint64_t*)(sym + 0x50); if (!off || off + size > symsize) { printf("no names in the file\n"); return; }
  const uint32_t* info = (const uint32_t*)(sym + off); uint64_t want = (uint64_t)mh - cache;
  char p[1024]; snprintf(p, sizeof p, "%s/%s.names", out, base); FILE* f = fopen(p, "w"); int n = 0;
  for (uint32_t i = 0; i < info[5]; i++) {
    const uint8_t* e = sym + off + info[4] + 16 * i; if (*(uint64_t*)e != want) continue;
    uint32_t start = *(uint32_t*)(e + 8), count = *(uint32_t*)(e + 12);
    for (uint32_t k = 0; k < count; k++) { const struct nlist_64* s = (const struct nlist_64*)(sym + off + info[0]) + start + k; const char* name = (const char*)(sym + off + info[2]) + s->n_un.n_strx; if (s->n_value) { fprintf(f, "%llx %s\n", (unsigned long long)(s->n_value + slide), name); n++; } }
  }
  fclose(f); printf("%s: %d own names\n", base, n);
}
int main(int argc, char** argv) {
  const char* out = argv[1]; const char* sf = argv[2];
  int fd = open(sf, O_RDONLY); struct stat st; if (fd >= 0 && !fstat(fd, &st)) { symsize = st.st_size; sym = mmap(0, symsize, PROT_READ, MAP_PRIVATE, fd, 0); if (sym == MAP_FAILED) sym = 0; }
  printf("file of names: %s %zu\n", sym ? "read" : "missing", symsize);
  for (int a = 3; a < argc; a++) {
    if (!dlopen(argv[a], RTLD_NOW)) { printf("not opened: %s\n", argv[a]); }
    const char* want = strrchr(argv[a], '/') + 1;
    for (uint32_t i = 0; i < _dyld_image_count(); i++) {
      const char* n = _dyld_get_image_name(i); const char* b = strrchr(n, '/'); if (!b || strcmp(b + 1, want)) continue;
      const struct mach_header_64* mh = (const struct mach_header_64*)_dyld_get_image_header(i); intptr_t slide = _dyld_get_image_vmaddr_slide(i);
      char p[1024]; snprintf(p, sizeof p, "%s/%s.index", out, want); FILE* ix = fopen(p, "w"); long total = 0; fprintf(ix, "header %llx slide %llx\n", (unsigned long long)mh, (unsigned long long)slide);
      const uint8_t* c = (const uint8_t*)(mh + 1); const struct symtab_command* st = 0; uint64_t link = 0, linkoff = 0;
      for (uint32_t k = 0; k < mh->ncmds; k++) {
        const struct load_command* lc = (const struct load_command*)c;
        if (lc->cmd == LC_SEGMENT_64) { const struct segment_command_64* s = (const void*)lc; const struct section_64* q = (const void*)(s + 1); if (!strcmp(s->segname, "__LINKEDIT")) { link = s->vmaddr + slide; linkoff = s->fileoff; }
          for (uint32_t j = 0; j < s->nsects; j++) { if ((q[j].flags & SECTION_TYPE) == S_ZEROFILL || !q[j].size) continue; char fn[1100]; snprintf(fn, sizeof fn, "%s/%s.%.16s.%.16s", out, want, q[j].segname, q[j].sectname); FILE* f = fopen(fn, "w"); fwrite((void*)(q[j].addr + slide), 1, q[j].size, f); fclose(f); total += q[j].size; fprintf(ix, "%.16s %.16s %llx %llx\n", q[j].segname, q[j].sectname, (unsigned long long)(q[j].addr + slide), (unsigned long long)q[j].size); } }
        if (lc->cmd == LC_SYMTAB) st = (const void*)lc;
        c += lc->cmdsize;
      }
      fclose(ix); printf("%s: %ld bytes\n", want, total);
      if (st && link) { snprintf(p, sizeof p, "%s/%s.public", out, want); FILE* f = fopen(p, "w"); const struct nlist_64* s = (const void*)(link + (st->symoff - linkoff)); const char* str = (const char*)(link + (st->stroff - linkoff)); int m = 0; for (uint32_t k = 0; k < st->nsyms; k++) if ((s[k].n_type & N_TYPE) == N_SECT && s[k].n_value) { fprintf(f, "%llx %s\n", (unsigned long long)(s[k].n_value + slide), str + s[k].n_un.n_strx); m++; } fclose(f); printf("%s: %d public names\n", want, m); }
      names(out, want, mh, slide); break;
    }
  }
  return 0;
}
