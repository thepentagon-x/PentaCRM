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
/** An Excel file is a ZIP file, and a tiny one can unpack to gigabytes. */
const MAX_UNPACKED_BYTES = 25 * 1024 * 1024;

const tooManyRows = () =>
  invalid(`A file can hold up to ${MAX_ROWS.toLocaleString('en')} rows. Split it and import each part.`);
const tooManyColumns = () => invalid(`A file can hold up to ${MAX_COLUMNS} columns`);

/** Counts bytes while unpacking, because the sizes a file states about itself can be false. */
async function assertUnpackedSize(data: Buffer): Promise<void> {
  const zip = await JSZip.loadAsync(data);
  let total = 0;
  for (const entry of Object.values(zip.files)) {
    if (entry.dir) continue;
    // jszip returns an old kind of stream; wrap() makes it one that can be read with a loop.
    for await (const chunk of new Readable().wrap(entry.nodeStream())) {
      total += chunk.length;
      if (total > MAX_UNPACKED_BYTES)
        throw invalid('This file is too large once opened. Split it and import each part.');
    }
  }
}

/** Stops at the limits instead of reading everything first. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const endCell = () => {
    row.push(cell.trim());
    cell = '';
    if (row.length > MAX_COLUMNS) throw tooManyColumns();
  };
  const endRow = () => {
    endCell();
    if (row.some(Boolean)) rows.push(row);
    row = [];
    if (rows.length > MAX_ROWS + 1) throw tooManyRows();
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (text[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = false;
    } else if (ch === '"' && cell.trim() === '') {
      cell = '';
      quoted = true;
    } else if (ch === ',') endCell();
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      endRow();
    } else cell += ch;
  }
  if (cell || row.length > 0) endRow();
  return rows;
}

function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString();
  if (typeof value !== 'object') return String(value).trim();
  if ('richText' in value)
    return value.richText
      .map((t) => t.text)
      .join('')
      .trim();
  if ('text' in value) return cellText(value.text as ExcelJS.CellValue);
  // Only the stored result of a formula is read. Formulas are never run.
  if ('result' in value) return cellText(value.result);
  return '';
}

async function readSheet(data: Buffer): Promise<string[][]> {
  await assertUnpackedSize(data);
  const book = new ExcelJS.Workbook();
  // Both of these can name a range of billions of cells, which the library would create one by one.
  await book.xlsx.load(data as unknown as ArrayBuffer, { ignoreNodes: ['mergeCells', 'dataValidations'] });
  const sheet = book.worksheets[0];
  if (!sheet) return [];
  if (sheet.rowCount > MAX_ROWS + 1) throw tooManyRows();
  if (sheet.columnCount > MAX_COLUMNS) throw tooManyColumns();
  return Array.from({ length: sheet.rowCount }, (_, r) =>
    Array.from({ length: sheet.columnCount }, (_, i) => cellText(sheet.getRow(r + 1).getCell(i + 1).value)),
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
  const width = Math.max(...cells.map((row) => row.length));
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
