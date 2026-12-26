// node cdmpatch.mjs <chrome.dll> <zero|cdm|exe>: a trial change of the call that hands the browser's files to Widevine (build 38 only)
import { openSync, readSync, writeSync, closeSync } from 'node:fs';
const [file, way] = process.argv.slice(2), fd = openSync(file, 'r+'), off = va => va - 0x187000000 + 0x7000000 - 0x1000 + 0x600;
const CALL = 0x18768d04c, SPARE = 0x18768cfc3, hex = s => Buffer.from(s.replace(/ /g, ''), 'hex');
const rel = (from, to) => { const b = Buffer.alloc(5); b[0] = 0xe9; b.writeInt32LE(to - (from + 5), 1); return b; };
const check = (va, want) => { const b = Buffer.alloc(want.length); readSync(fd, b, 0, b.length, off(va)); if (!b.equals(want)) throw new Error('other bytes at ' + va.toString(16) + ': ' + b.toString('hex')); };
const put = (va, b) => writeSync(fd, b, 0, b.length, off(va));
check(CALL, hex('48 8b 4c 24 20 48 8b 54 24 28 48 8b 44 24 30 ff 15')); check(SPARE, hex('b9 02 00 00 00 e8'));
if (way === 'zero') put(CALL, hex('31 c9 0f 1f 00 31 d2 0f 1f 00'));              // no files
else {                                                                            // one file of the list (24 bytes each)
  const code = way === 'cdm' ? hex('48 8b 4c 24 48 48 83 e9 18 6a 01 5a 48 8b 44 24 30') : hex('48 8b 4c 24 40 90 90 90 90 6a 01 5a 48 8b 44 24 30');
  put(SPARE, Buffer.concat([code, rel(SPARE + code.length, CALL + 15)])); put(CALL, rel(CALL, SPARE));
}
closeSync(fd); console.log('changed:', way);
