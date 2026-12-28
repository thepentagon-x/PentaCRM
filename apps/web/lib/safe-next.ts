/** Where to go after signing in. Only pages of this app: a full address would send people to another site. */
export function safeNext(next: string | null): string {
  if (!next) return '/dashboard';
  const url = new URL(next, 'http://app.invalid');
  return next.startsWith('/') && url.origin === 'http://app.invalid' ? url.pathname + url.search : '/dashboard';
}
