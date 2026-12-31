import { existsSync, globSync, readFileSync } from 'node:fs';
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

test('every name the guide shows in bold is still somewhere in the app', () => {
  const root = join(import.meta.dirname, '../../..');
  const files = globSync(
    [
      'apps/web/{features,components,lib}/**/*.{ts,tsx}',
      'packages/{contracts,domain}/src/**/*.ts',
      'packages/connectors/*/src/**/*.ts',
    ],
    { cwd: root },
  ).filter((f) => !/node_modules|\.test\.|features.guide/.test(f));
  const app = files
    .map((f) => readFileSync(join(root, f), 'utf8'))
    .join(' ')
    .replace(/\s+/g, ' ')
    .toLowerCase();
  // Keys on a keyboard, and states that the screen makes from their code, such as REQUIRES_ATTENTION.
  const isKnown = (name: string) =>
    /^(⌘ K|Enter)$/.test(name) ||
    app.includes(name.toLowerCase()) ||
    app.includes(`'${name.toLowerCase().replaceAll(' ', '_')}'`) ||
    app.includes(`${name.toLowerCase().replaceAll(' ', '_')}:`);
  const texts = articles.flatMap((a) =>
    [a.text, ...(a.steps ?? []), ...(a.points ?? []), a.tip].filter((t) => t !== undefined),
  );
  const names = texts.flatMap((t) => t.split('**').filter((_, i) => i % 2));
  expect(names.length).toBeGreaterThan(200);
  expect([...new Set(names)].filter((n) => !isKnown(n))).toEqual([]);
  // An odd number of marks would show the rest of the sentence in bold.
  expect(texts.filter((t) => t.split('**').length % 2 === 0)).toEqual([]);
});
