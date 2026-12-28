/** Reading and writing CSV and Excel files. */
import { invalid } from '@pentacrm/domain';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { PassThrough, Readable } from 'node:stream';

export type Cell = string | number | boolean | Date | null;
export interface Table {
  columns: string[];
  /** Cell text, in column order. */
  rows: string[][];
}

const MAX_ROWS = 10_000;
const MAX_COLUMNS = 100;
/** Excel's own limit for one cell. */
const MAX_CELL_CHARS = 32_767;
/** An Excel file is a ZIP file, and a tiny one can unpack to gigabytes. */
const MAX_UNPACKED_BYTES = 25 * 1024 * 1024;
/** Cells can share one stored text, so the text read can be far larger than the unpacked file. */
const MAX_TEXT_CHARS = 50_000_000;
/**
 * Parts of a sheet an import does not need. Several name a range of cells or columns, and the library
 * creates every one of them, however many billions there are.
 */
const IGNORED_NODES = [
  'autoFilter',
  'colBreaks',
  'cols',
  'conditionalFormatting',
  'dataValidations',
  'drawing',
  'extLst',
  'headerFooter',
  'hyperlinks',
  'legacyDrawing',
  'mergeCells',
  'pageMargins',
  'pageSetup',
  'picture',
  'printOptions',
  'rowBreaks',
  'sheetPr',
  'sheetProtection',
  'sheetViews',
  'tableParts',
];

const tooManyRows = () =>
  invalid(`A file can hold up to ${MAX_ROWS.toLocaleString('en')} rows. Split it and import each part.`);
const tooManyColumns = () => invalid(`A file can hold up to ${MAX_COLUMNS} columns`);
const tooLong = () => invalid(`A cell can hold up to ${MAX_CELL_CHARS.toLocaleString('en')} characters`);
const tooLarge = () => invalid('This file is too large once opened. Split it and import each part.');

/** Stops at the limits instead of reading everything first. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  /** Something other than spaces came before, so a quote mark is part of the text. */
  let started = false;
  const add = (ch: string) => {
    cell += ch;
    if (ch !== ' ' && ch !== '\t') started = true;
    if (cell.length > MAX_CELL_CHARS) throw tooLong();
  };
  const endCell = () => {
    row.push(cell.trim());
    cell = '';
    started = false;
    if (row.length > MAX_COLUMNS) throw tooManyColumns();
  };
  const endRow = () => {
    endCell();
    if (row.some(Boolean)) rows.push(row);
    row = [];
    if (rows.length > MAX_ROWS + 1) throw tooManyRows();
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text.charAt(i);
    if (quoted) {
      if (ch !== '"') add(ch);
      else if (text[i + 1] === '"') {
        add('"');
        i++;
      } else quoted = false;
    } else if (ch === '"' && !started) {
      cell = '';
      started = true;
      quoted = true;
    } else if (ch === ',') endCell();
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      endRow();
    } else add(ch);
  }
  if (cell || row.length > 0) endRow();
  return rows;
}

function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString();
  if (typeof value !== 'object') return String(value).trim();
  if ('richText' in value) {
    let text = '';
    for (const run of value.richText) {
      text += run.text;
      if (text.length > MAX_CELL_CHARS) throw tooLong();
    }
    return text.trim();
  }
  if ('text' in value) return cellText(value.text as ExcelJS.CellValue);
  // Only the stored result of a formula is read. Formulas are never run.
  if ('result' in value) return cellText(value.result);
  return '';
}

/**
 * Counts bytes while unpacking, because the sizes a file states about itself can be false. Then hides
 * named ranges, which the library also expands cell by cell and has no option to skip.
 */
async function openSafely(data: Buffer): Promise<Buffer> {
  const zip = await JSZip.loadAsync(data);
  let total = 0;
  for (const entry of Object.values(zip.files)) {
    if (entry.dir) continue;
    // jszip returns an old kind of stream; wrap() makes it one that can be read with a loop.
    for await (const chunk of new Readable().wrap(entry.nodeStream())) {
      total += chunk.length;
      if (total > MAX_UNPACKED_BYTES) throw tooLarge();
    }
  }
  for (const entry of zip.file(/workbook\.xml$/i))
    zip.file(entry.name, (await entry.async('string')).replaceAll('definedName', 'ignoredName'));
  return zip.generateAsync({ type: 'nodebuffer', compression: 'STORE' });
}

async function readSheet(data: Buffer): Promise<string[][]> {
  const safe = await openSafely(data);
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(safe as unknown as ArrayBuffer, { ignoreNodes: IGNORED_NODES });
  const sheet = book.worksheets[0];
  if (!sheet) return [];
  if (sheet.rowCount > MAX_ROWS + 1) throw tooManyRows();
  if (sheet.columnCount > MAX_COLUMNS) throw tooManyColumns();
  let total = 0;
  const read = (value: ExcelJS.CellValue) => {
    const text = cellText(value);
    total += text.length;
    if (total > MAX_TEXT_CHARS) throw tooLarge();
    return text;
  };
  return Array.from({ length: sheet.rowCount }, (_, r) =>
    Array.from({ length: sheet.columnCount }, (_, i) => read(sheet.getRow(r + 1).getCell(i + 1).value)),
  ).filter((row) => row.some(Boolean));
}

/** The first sheet of a file. The first row holds the column names. */
export async function readTable(data: Buffer, fileName: string): Promise<Table> {
  let cells: string[][];
  try {
    if (/\.xlsx$/i.test(fileName)) cells = await readSheet(data);
    else if (/\.csv$/i.test(fileName)) cells = parseCsv(new TextDecoder().decode(data));
    else throw invalid('Choose a .csv or .xlsx file');
  } catch (error) {
    if (error instanceof Error && error.name === 'DomainError') throw error;
    throw invalid('This file could not be read. Save it again as CSV or Excel and retry.');
  }
  const [names, ...rows] = cells;
  if (!names || rows.length === 0) throw invalid('This file needs a row of column names and at least one row below it');
  const width = cells.reduce((most, row) => Math.max(most, row.length), 0);
  const seen = new Map<string, number>();
  const columns = Array.from({ length: width }, (_, i) => {
    const base = names[i] || `Column ${i + 1}`;
    const times = (seen.get(base) ?? 0) + 1;
    seen.set(base, times);
    return times === 1 ? base : `${base} (${times})`;
  });
  return { columns, rows };
}

/**
 * Text that a spreadsheet would run as a formula gets a leading quote mark. Plain numbers and phone
 * numbers such as +1 212 555 0100 are safe and stay as they are.
 */
export function csvCell(value: Cell): string {
  if (value === null) return '';
  if (value instanceof Date) return value.toISOString();
  if (typeof value !== 'string') return String(value);
  const safe = /^[=+\-@\t\r]/.test(value) && !/^[+-]?[\d\s().-]+$/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/** Writes rows as they arrive, so a large export does not fill the memory. */
export function writeTable(
  format: 'csv' | 'xlsx',
  columns: string[],
  batches: AsyncIterable<Cell[][]> | Iterable<Cell[][]>,
): Readable {
  if (format === 'csv') {
    const line = (cells: Cell[]) => `${cells.map(csvCell).join(',')}\r\n`;
    return Readable.from(
      (async function* () {
        // The byte order mark makes Excel read the file as UTF-8.
        yield `\uFEFF${line(columns)}`;
        for await (const rows of batches) if (rows.length > 0) yield rows.map(line).join('');
      })(),
    );
  }
  const out = new PassThrough();
  const write = async () => {
    const book = new ExcelJS.stream.xlsx.WorkbookWriter({ stream: out });
    const sheet = book.addWorksheet('Export', { views: [{ state: 'frozen', ySplit: 1 }] });
    sheet.addRow(columns).commit();
    for await (const rows of batches) for (const row of rows) sheet.addRow(row).commit();
    sheet.commit();
    await book.commit();
  };
  write().catch((error: unknown) => out.destroy(error instanceof Error ? error : new Error('Export failed')));
  return out;
}
