/** Where to go after signing in. Only pages of this app: a full address would send people to another site. */
export function safeNext(next: string | null): string {
  if (!next?.startsWith('/')) return '/dashboard';
  try {
    const url = new URL(next, 'http://app.invalid');
    // Checked after parsing: "/.//evil.example" starts with one slash but resolves to two.
    const path = url.pathname + url.search;
    return url.origin === 'http://app.invalid' && !path.startsWith('//') ? path : '/dashboard';
  } catch {
    return '/dashboard';
  }
}
