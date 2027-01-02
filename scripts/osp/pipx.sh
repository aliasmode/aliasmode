#!/bin/bash
# pipx2.sh <claimed system> <all|video> <rounds> [headed]: three loops one after the other; with USECDB=1 Microsoft's debugger is attached to the browser
T="${RUNNER_TEMP//\\//}"; export PYTHONPATH="$(cygpath -w "$T/fx/python/src")" CAMOUFOX_EXECUTABLE_PATH="$(cygpath -w "$T/b/aliasmode.exe")"
if [ -n "${USECDB:-}" ]; then
  export CDB='C:\Program Files (x86)\Windows Kits\10\Debuggers\x64\cdb.exe' CDBCMD="$(cygpath -w "$T/cmds.txt")"
  printf '%s\r\n' '.symfix' 'sxd av' 'sxd eh' 'sxn out' 'sxe epr' 'g' '.lastevent' 'r' 'kn 90' '.echo ===ub' 'ub @rip L30' 'u @rip L6' '.echo ===stack' 'dps @rsp L180' '.echo ===all' '~*kn 30' '.echo ===mods' 'lm m xul' 'lm m mozglue' 'lm m ntdll' 'lm m ucrtbase' 'q' > "$T/cmds.txt"
fi
for k in 1 2 3; do export CDBLOG="$(cygpath -w "$T/out")\\cdb-$k"; timeout 420 python scripts/osp/piploop.py "$(cygpath -w "$T/fx/browser/tests/playwright/patches")" "$CAMOUFOX_EXECUTABLE_PATH" "$1" "$3" "$2" ${4:-} > "$T/out/loop-$k.txt" 2> "$T/out/loop-$k.err"; grep -a -E " ok |STOPPED" "$T/out/loop-$k.txt"; sleep 8; taskkill //F //IM cdb.exe > /dev/null 2>&1; taskkill //F //IM aliasmode.exe > /dev/null 2>&1; done
ls -la "$T/out" | head -40
bun scripts/gates/lab.mjs seal "$T/out" "$T/out.enc"
