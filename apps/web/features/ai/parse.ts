/** The few marks an answer may have. Everything else stays plain text, so an answer cannot load or run anything. */
export type Part = { text: string; isBold?: boolean; href?: string };
export type Block = { type: 'text' | 'list'; lines: Part[][] };

const MARKS = /\[\[(lead|deal|contact|organization|task):([0-9a-f-]{36})\|([^\]\n]+)\]\]|\*\*(.+?)\*\*/gi;

function parseLine(line: string, isBold?: boolean): Part[] {
  const parts: Part[] = [];
  let from = 0;
  const plain = (text: string) => text && parts.push(isBold ? { text, isBold } : { text });
  for (const m of line.matchAll(MARKS)) {
    plain(line.slice(from, m.index));
    const [whole, type, id, name, bold] = m;
    if (bold) parts.push(...parseLine(bold, true));
    // Tasks have no page of their own.
    else if (name)
      parts.push({ text: name, href: type?.toLowerCase() === 'task' ? '/tasks' : `/${type?.toLowerCase()}s/${id}` });
    from = m.index + whole.length;
  }
  plain(line.slice(from));
  return parts;
}

export function parseAnswer(text: string): Block[] {
  const blocks: Block[] = [];
  let isNew = true;
  // While an answer is still being written, its last link may be half there.
  for (const raw of text.replace(/\[\[[^\]]*\]?$/, '').split('\n')) {
    const item = /^\s*(?:[-*•]|\d+[.)])\s+(.*)$/.exec(raw);
    const line = item ? (item[1] ?? '') : raw.replace(/^#+\s*/, '');
    if (!line.trim()) {
      isNew = true;
      continue;
    }
    const type = item ? 'list' : 'text';
    const last = blocks.at(-1);
    if (last?.type === type && (!isNew || type === 'list')) last.lines.push(parseLine(line));
    else blocks.push({ type, lines: [parseLine(line)] });
    isNew = false;
  }
  return blocks;
}
