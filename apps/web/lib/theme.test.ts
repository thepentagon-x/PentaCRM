import { readFileSync } from 'node:fs';
import path from 'node:path';
import { DEFAULT_APPEARANCE, THEME_COLORS } from '@pentacrm/contracts';
import { expect, test } from 'vitest';
import { appearanceStyle, contrast, shades } from './theme';

const css = readFileSync(path.join(import.meta.dirname, '../../../packages/ui/src/styles.css'), 'utf8');
const tokens = new Map(
  [...css.matchAll(/--color-([\w-]+): light-dark\((#\w{6}), (#\w{6})\)/g)].map((m) => [m[1], [m[2], m[3]]] as const),
);
const token = (name: string, scheme: 'light' | 'dark') => {
  const value = tokens.get(name)?.[scheme === 'light' ? 0 : 1];
  if (!value) throw new Error(`No color ${name}`);
  return value;
};
const SCHEMES = ['light', 'dark'] as const;

test('text can be read on every background it is used on', () => {
  const pairs = [
    ...['canvas', 'shell', 'raised', 'hover'].flatMap((bg) => [
      ['ink', bg],
      ['muted', bg],
    ]),
    ['danger', 'canvas'],
    ['danger', 'danger-soft'],
    ['on-fill', 'danger'],
    ['warn', 'warn-soft'],
    ...['gray', 'blue', 'teal', 'amber', 'violet', 'green', 'red', 'pink'].map((t) => [`${t}-ink`, `${t}-soft`]),
  ] as [string, string][];
  for (const scheme of SCHEMES)
    for (const [text, bg] of pairs)
      expect(contrast(token(text, scheme), token(bg, scheme)), `${scheme}: ${text} on ${bg}`).toBeGreaterThanOrEqual(
        4.5,
      );
});

test('any color someone picks stays readable, in light and dark and in black and white', () => {
  const picks = [...Object.values(THEME_COLORS), '#ffffff', '#000000', '#ffff00', '#00ff00', '#0000ff', '#7f7f7f'];
  for (const color of picks)
    for (const isMono of [false, true])
      for (const scheme of SCHEMES) {
        const s = shades({ color, isMono }, scheme);
        const label = `${color} ${isMono} ${scheme}`;
        for (const bg of ['canvas', 'shell', 'hover'])
          expect(contrast(s.fill, token(bg, scheme)), `${label} on ${bg}`).toBeGreaterThanOrEqual(4.5);
        for (const fill of [s.fill, s.strong])
          expect(contrast(token('on-fill', scheme), fill), `text on ${label}`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(s.text, s.soft), `${label} on its tint`).toBeGreaterThanOrEqual(4.5);
      }
});

test('the defaults in the style sheet are the ones a new person gets', () => {
  for (const [name, value] of Object.entries(appearanceStyle(DEFAULT_APPEARANCE)))
    if (name.startsWith('--')) expect(css).toContain(`${name}: ${value};`);
});
