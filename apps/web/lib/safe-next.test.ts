import { expect, it } from 'vitest';
import { safeNext } from './safe-next';

it('only returns to pages of this app', () => {
  expect(safeNext('/leads?page=2')).toBe('/leads?page=2');
  for (const bad of [
    null,
    '',
    '//evil.example',
    '/\\evil.example',
    '/\t/evil.example',
    'https://evil.example',
    'javascript:alert(1)',
    '/.//evil.example',
    '/x/..//evil.example',
    '/%2e//evil.example',
    '//[',
  ]) {
    expect(safeNext(bad)).toBe('/dashboard');
  }
});
