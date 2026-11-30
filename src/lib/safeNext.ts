// Only allow redirects to pages inside our own site ("/checkout"),
// never "https://evil.com" or "//evil.com" (an "open redirect" vulnerability).
export function safeNext(next: string | null): string {
  return next && next.startsWith('/') && !next.startsWith('//') ? next : '/'
}
