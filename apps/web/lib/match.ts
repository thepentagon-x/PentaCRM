/** Whether every word someone typed starts a word in the text. Small letters, capitals and accents are alike. */
const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
export function matches(query: string, text: string): boolean {
  const words = plain(text).split(/[^\p{L}\p{N}]+/u);
  return plain(query)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .every((q) => words.some((w) => w.startsWith(q)));
}

/** Those that match, with matches in the title first. */
export const search = <T extends { title: string; text: string }>(items: T[], query: string): T[] =>
  items
    .filter((i) => matches(query, `${i.title} ${i.text}`))
    .sort((a, b) => Number(matches(query, b.title)) - Number(matches(query, a.title)));
