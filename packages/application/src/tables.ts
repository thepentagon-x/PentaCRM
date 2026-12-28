/** Reading and writing CSV and Excel files. */
import { invalid } from '@pentacrm/domain';
import ExcelJS from 'exceljs';
import { PassThrough, Readable } from 'node:stream';

export type Cell = string | number | boolean | Date | null;
export interface Table {
  columns: string[];
  /** Cell text, in column order. */
  rows: string[][];
}

const MAX_ROWS = 10_000;
const MAX_COLUMNS = 100;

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

/** The first sheet of a file. The first row holds the column names. */
export async function readTable(data: Buffer, fileName: string): Promise<Table> {
  const book = new ExcelJS.Workbook();
  try {
    if (/\.xlsx$/i.test(fileName)) await book.xlsx.load(data as unknown as ArrayBuffer);
    else if (/\.csv$/i.test(fileName))
      // Kept as text: guessing types would turn phone numbers into numbers.
      await book.csv.read(Readable.from([new TextDecoder().decode(data)]), { map: (v: unknown) => v });
    else throw invalid('Choose a .csv or .xlsx file');
  } catch (error) {
    if (error instanceof Error && error.name === 'DomainError') throw error;
    throw invalid('This file could not be read. Save it again as CSV or Excel and retry.');
  }
  const sheet = book.worksheets[0];
  if (!sheet || sheet.rowCount < 2)
    throw invalid('This file needs a row of column names and at least one row below it');
  if (sheet.rowCount > MAX_ROWS + 1)
    throw invalid(`A file can hold up to ${MAX_ROWS.toLocaleString('en')} rows. Split it and import each part.`);
  if (sheet.columnCount > MAX_COLUMNS) throw invalid(`A file can hold up to ${MAX_COLUMNS} columns`);
  const read = (row: ExcelJS.Row) =>
    Array.from({ length: sheet.columnCount }, (_, i) => cellText(row.getCell(i + 1).value));
  const seen = new Map<string, number>();
  const columns = read(sheet.getRow(1)).map((name, i) => {
    const base = name || `Column ${i + 1}`;
    const times = (seen.get(base) ?? 0) + 1;
    seen.set(base, times);
    return times === 1 ? base : `${base} (${times})`;
  });
  const rows: string[][] = [];
  for (let i = 2; i <= sheet.rowCount; i++) {
    const row = read(sheet.getRow(i));
    if (row.some(Boolean)) rows.push(row);
  }
  if (rows.length === 0) throw invalid('This file has no rows below the column names');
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
