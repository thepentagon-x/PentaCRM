import type { Appearance, ColorChoice } from '@pentacrm/contracts';

/** Holds the look for the first paint. Not a secret, and no personal data. */
export const LOOK_COOKIE = 'pentacrm_look';

type Rgb = [number, number, number];
const parse = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
const mix = (a: string, b: string, share: number): string => {
  const [from, to] = [parse(a), parse(b)];
  return `#${from
    .map((v, i) =>
      Math.round(v + ((to[i] ?? 0) - v) * share)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
};
const luminance = (hex: string) => {
  const [r, g, b] = parse(hex).map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** WCAG contrast between two colors, from 1 to 21. */
export const contrast = (a: string, b: string): number => {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y) as [number, number];
  return (high + 0.05) / (low + 0.05);
};

/** Backgrounds that a color must stand out from. The first is the page, the second the busiest one it is used on. */
const SCHEMES = {
  light: { page: '#ffffff', busiest: '#efefed', toward: '#000000' },
  dark: { page: '#191919', busiest: '#2f2f2f', toward: '#ffffff' },
} as const;
type Scheme = keyof typeof SCHEMES;

/** The color itself, or the nearest darker (on dark pages: lighter) one that can be read on this background. */
function readable(hex: string, background: string, scheme: Scheme): string {
  let result = hex;
  for (let share = 0.04; contrast(result, background) < 4.5 && share <= 1; share += 0.04)
    result = mix(hex, SCHEMES[scheme].toward, share);
  return result;
}

/** What a chosen color becomes: a fill or link, the same when pointed at, a tint, and text on that tint. */
export function shades({ color, isMono }: ColorChoice, scheme: Scheme) {
  const { page, busiest, toward } = SCHEMES[scheme];
  const base = isMono ? toward : color;
  const fill = readable(base, busiest, scheme);
  const soft = mix(page, base, isMono ? 0.1 : scheme === 'light' ? 0.12 : 0.22);
  return {
    fill,
    strong: isMono ? mix(fill, page, 0.2) : mix(fill, toward, 0.16),
    soft,
    text: readable(base, soft, scheme),
  };
}

/** Styles for the page element. They replace the defaults in styles.css. */
export function appearanceStyle({ mode, primary, secondary, tertiary }: Appearance) {
  const both = (choice: ColorChoice, shade: keyof ReturnType<typeof shades>) =>
    `light-dark(${shades(choice, 'light')[shade]}, ${shades(choice, 'dark')[shade]})`;
  return {
    colorScheme: mode === 'system' ? 'light dark' : mode,
    '--color-accent': both(primary, 'fill'),
    '--color-accent-strong': both(primary, 'strong'),
    '--color-select': both(secondary, 'text'),
    '--color-select-soft': both(secondary, 'soft'),
    '--color-mark': both(tertiary, 'fill'),
  };
}
