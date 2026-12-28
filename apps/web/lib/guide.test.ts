import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { TOPICS } from '@/features/guide/content';
import { ACTIONS, PLACES } from '@/features/search/commands';
import { matches, search } from './match';
import { PAGES, pageFor } from './pages';

const articles = TOPICS.flatMap((t) => t.articles);
const ids = [...TOPICS, ...articles].map((x) => x.id);

test('every anchor in the guide is there once, and every page points to one', () => {
  expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
  expect(PAGES.filter((p) => !ids.includes(p.guide)).map((p) => p.href)).toEqual([]);
});

test('links in the menu, the search and the guide lead to screens that exist', () => {
  const links = [
    ...PAGES.map((p) => p.href),
    ...[...PLACES, ...ACTIONS].flatMap((c) => (c.href && !c.isExternal ? [c.href] : [])),
    ...articles.flatMap((a) => (a.open ? [a.open.href] : [])),
  ].map((href) => href.replace(/[?#].*/, ''));
  const app = join(import.meta.dirname, '../app/(app)');
  const isScreen = (path: string) =>
    [path, path.replace(/\/[^/]+$/, '/[connectorKey]'), path.replace(/\/[^/]+$/, '/[id]')].some((p) =>
      existsSync(join(app, p, 'page.tsx')),
    );
  expect([...new Set(links)].filter((l) => l !== '/settings' && !isScreen(l))).toEqual([]);
});

test('a link asks for the permission of the page it leads to', () => {
  const open = PLACES.filter((c) => c.href && !c.isExternal && pageFor(c.href.replace(/[?#].*/, ''))?.permission);
  expect(open.filter((c) => !c.permission).map((c) => c.title)).toEqual([]);
});

test('search needs every word, ignores accents, and puts titles first', () => {
  expect(matches('dark theme', 'Use the dark theme')).toBe(true);
  expect(matches('dark blue', 'Use the dark theme')).toBe(false);
  expect(matches('cafe', 'Café')).toBe(true);
  expect(
    search(
      [
        { title: 'General', text: 'currency' },
        { title: 'Currency', text: '' },
      ],
      'curr',
    )[0]?.title,
  ).toBe('Currency');
  for (const word of ['theme', 'documentation', 'currency', 'password', 'gmail', 'black white', 'time zone'])
    expect(search([...PLACES, ...ACTIONS], word).length, word).toBeGreaterThan(0);
});
