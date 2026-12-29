(async () => {
  const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  const pack = async (format, data) => new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new CompressionStream(format))).arrayBuffer());
  let text = ''; let n = 7; for (let i = 0; i < 6000; i++) { n = (n * 48271) % 2147483647; text += 'the quick brown fox jumps over lazy dogs '.slice(n % 30, n % 30 + 3 + n % 9); }
  const out = {};
  for (const f of ['gzip', 'deflate', 'deflate-raw', 'brotli', 'zstd']) { try { const b = await pack(f, 'x'); const l = await pack(f, text); out[f] = { head: hex(b.slice(0, 14)), size: l.length, sha: hex(new Uint8Array(await crypto.subtle.digest('SHA-256', l))).slice(0, 16) }; } catch (e) { out[f] = String(e).slice(0, 60); } }
  return out;
})()
