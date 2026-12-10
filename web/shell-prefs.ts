/* Small UI choices that must outlive a restart. The desktop shell serves the UI
   from a new loopback port each launch, which empties localStorage; a cookie is
   bound to the host only, so it stays (the theme is kept the same way). */

export function prefCookie(name: string, value: string): string {
  return `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=31536000; SameSite=Strict`;
}

export function readPrefCookie(cookieHeader: string, name: string): string | null {
  const prefix = `${name}=`;
  for (const part of cookieHeader.split(";")) {
    const cookie = part.trim();
    if (!cookie.startsWith(prefix)) continue;
    try { return decodeURIComponent(cookie.slice(prefix.length)); } catch { return null; }
  }
  return null;
}

export function readPref(name: string): string | null {
  try { return readPrefCookie(document.cookie, name); } catch { return null; }
}

export function writePref(name: string, value: string): void {
  try { document.cookie = prefCookie(name, value); } catch { /* cookies disabled */ }
}
