/**
 * Reads the first sheet of an Excel file as a stream, checking every limit as each part arrives.
 * General spreadsheet libraries build the whole workbook first, and a tiny file can describe billions
 * of cells. Only cell values are read here. Formulas, ranges and styles other than dates are skipped.
 */
import type { DomainError } from '@pentacrm/domain';
import JSZip from 'jszip';
import path from 'node:path';
import { Readable } from 'node:stream';
import { SaxesParser } from 'saxes';

export interface Limits {
  rows: number;
  columns: number;
  cellChars: number;
  /** All parts of the file together, once unpacked. */
  unpackedBytes: number;
  tooManyRows: () => DomainError;
  tooManyColumns: () => DomainError;
  tooLong: () => DomainError;
  tooLarge: () => DomainError;
}
type Attributes = Record<string, string>;
interface Handlers {
  open?: (tag: string, attributes: Attributes) => void;
  text?: (text: string) => void;
  close?: (tag: string) => void;
}

/** Built-in number formats that show a date or time. */
const isDateFormat = (id: number, custom: Map<number, string>) => {
  const code = custom.get(id);
  if (code === undefined) return (id >= 14 && id <= 22) || (id >= 45 && id <= 47);
  return /[ymdhs]/i.test(code.replace(/"[^"]*"|\\.|\[[^\]]*\]/g, ''));
};
/** "AB12" is column 28, row 12. */
function position(reference: string | undefined): { column: number; row: number } | null {
  const match = /^([A-Z]{1,3})(\d{1,7})$/.exec(reference ?? '');
  if (!match) return null;
  const column = [...(match[1] ?? '')].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
  return { column, row: Number(match[2]) };
}

export async function readXlsx(data: Buffer, limits: Limits): Promise<string[][]> {
  const zip = await JSZip.loadAsync(data);
  let unpacked = 0;
  /** Names lose their prefix, because some programs write <x:row> for <row>. */
  const local = (name: string) => name.slice(name.indexOf(':') + 1);
  const scan = async (file: string, handlers: Handlers) => {
    const entry = zip.file(file);
    if (!entry) return;
    const parser = new SaxesParser();
    parser.on('error', (error) => {
      throw error;
    });
    parser.on('opentag', (tag) => handlers.open?.(local(tag.name), tag.attributes));
    parser.on('closetag', (tag) => handlers.close?.(local(tag.name)));
    const onText = handlers.text;
    if (onText) parser.on('text', onText);
    const decoder = new TextDecoder();
    // jszip returns an old kind of stream; wrap() makes it one that can be read with a loop.
    for await (const chunk of new Readable().wrap(entry.nodeStream())) {
      unpacked += chunk.length;
      if (unpacked > limits.unpackedBytes) throw limits.tooLarge();
      parser.write(decoder.decode(chunk, { stream: true }));
    }
    parser.close();
  };

  let relation = '';
  let from1904 = false;
  await scan('xl/workbook.xml', {
    open(tag, a) {
      if (tag === 'sheet') relation ||= Object.entries(a).find(([name]) => /^\w+:id$/.test(name))?.[1] ?? '';
      if (tag === 'workbookPr') from1904 = a.date1904 === '1' || a.date1904 === 'true';
    },
  });
  let sheet = 'xl/worksheets/sheet1.xml';
  await scan('xl/_rels/workbook.xml.rels', {
    open(tag, a) {
      if (tag === 'Relationship' && a.Id === relation && a.Target)
        sheet = path.posix.join(a.Target.startsWith('/') ? '' : 'xl', a.Target).replace(/^\//, '');
    },
  });

  const formats = new Map<number, string>();
  const isDate: boolean[] = [];
  let inCellStyles = false;
  await scan('xl/styles.xml', {
    open(tag, a) {
      if (tag === 'numFmt') formats.set(Number(a.numFmtId), a.formatCode ?? '');
      else if (tag === 'cellXfs') inCellStyles = true;
      else if (tag === 'xf' && inCellStyles) isDate.push(isDateFormat(Number(a.numFmtId ?? 0), formats));
    },
    close(tag) {
      if (tag === 'cellXfs') inCellStyles = false;
    },
  });

  let value = '';
  let reading = false;
  /** Pronunciation hints repeat the text in another script. */
  let hint = false;
  const text = (chunk: string) => {
    if (!reading || hint) return;
    value += chunk;
    if (value.length > limits.cellChars) throw limits.tooLong();
  };
  const shared: string[] = [];
  await scan('xl/sharedStrings.xml', {
    text,
    open(tag) {
      if (tag === 'si') value = '';
      else if (tag === 'rPh') hint = true;
      else if (tag === 't') reading = true;
    },
    close(tag) {
      if (tag === 't') reading = false;
      else if (tag === 'rPh') hint = false;
      else if (tag === 'si') shared.push(value.trim());
    },
  });

  const rows: string[][] = [];
  let row: string[] = [];
  let rowNumber = 0;
  let column = 0;
  let type = 'n';
  let style = 0;
  const cell = (): string => {
    if (type === 's') return shared[Number(value)] ?? '';
    if (type === 'b') return value === '1' ? 'true' : 'false';
    if (type === 'e') return '';
    if (type === 'n' && value && isDate[style]) {
      // Excel counts days from the end of 1899, or from 1904 in some old Mac files.
      const date = new Date(Math.round((Number(value) - 25_569 + (from1904 ? 1462 : 0)) * 86_400_000));
      return Number.isNaN(date.getTime()) ? '' : date.toISOString();
    }
    return value.trim();
  };
  await scan(sheet, {
    text,
    open(tag, a) {
      if (tag === 'row') {
        rowNumber = Number(a.r ?? rowNumber + 1);
        column = 0;
        row = [];
        if (!(rowNumber <= limits.rows)) throw limits.tooManyRows();
      } else if (tag === 'c') {
        column = position(a.r)?.column ?? column + 1;
        if (column > limits.columns) throw limits.tooManyColumns();
        type = a.t ?? 'n';
        style = Number(a.s ?? 0);
        value = '';
      } else if (tag === 'v' || tag === 't') reading = true;
      else if (tag === 'rPh') hint = true;
    },
    close(tag) {
      if (tag === 'v' || tag === 't') reading = false;
      else if (tag === 'rPh') hint = false;
      else if (tag === 'c') {
        while (row.length < column) row.push('');
        row[column - 1] = cell();
      } else if (tag === 'row' && row.some(Boolean)) {
        rows.push(row);
        if (rows.length > limits.rows) throw limits.tooManyRows();
      }
    },
  });
  return rows;
}
