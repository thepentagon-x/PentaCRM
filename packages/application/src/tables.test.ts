import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { expect, test } from 'vitest';
import { csvCell, parseCsv, readTable } from './tables';

const xlsx = async (rows: unknown[][]) => {
  const book = new ExcelJS.Workbook();
  book.addWorksheet('Leads').addRows(rows);
  return Buffer.from(await book.xlsx.writeBuffer());
};
/** Replaces the sheet's own XML, as someone building a hostile file would. */
const withSheet = async (change: (xml: string) => string) => {
  const zip = await JSZip.loadAsync(await xlsx([['Name'], ['Ada']]));
  const path = 'xl/worksheets/sheet1.xml';
  zip.file(path, change((await zip.file(path)?.async('string')) ?? ''));
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
};

test('CSV handles quotes, line breaks and blank lines', () => {
  expect(parseCsv('a,"b ""x"", y"\r\n\r\n"two\nlines", 3\n')).toEqual([
    ['a', 'b "x", y'],
    ['two\nlines', '3'],
  ]);
});

test('a small file that unpacks to a huge one is refused', async () => {
  const bomb = await withSheet((xml) => xml.replace('</worksheet>', `${' '.repeat(40_000_000)}</worksheet>`));
  expect(bomb.length).toBeLessThan(200_000);
  await expect(readTable(bomb, 'a.xlsx')).rejects.toThrow(/too large once opened/);
});

test('a merged range of billions of cells is ignored', async () => {
  const file = await withSheet((xml) =>
    xml.replace('</sheetData>', '</sheetData><mergeCells count="1"><mergeCell ref="A1:XFD1048576"/></mergeCells>'),
  );
  expect((await readTable(file, 'a.xlsx')).rows).toEqual([['Ada']]);
});

test('row and column limits', async () => {
  await expect(readTable(Buffer.from('a\n'.repeat(10_002)), 'a.csv')).rejects.toThrow(/10,000 rows/);
  await expect(readTable(Buffer.from(','.repeat(1_000_000)), 'a.csv')).rejects.toThrow(/100 columns/);
  await expect(readTable(Buffer.from('\n'.repeat(5_000_000)), 'a.csv')).rejects.toThrow(/row of column names/);
  expect((await readTable(Buffer.from('Name,Name\nA'), 'a.csv')).columns).toEqual(['Name', 'Name (2)']);
});

test('text that a spreadsheet would run is made safe', () => {
  expect(csvCell('=1+1')).toBe("'=1+1");
  expect(csvCell('@SUM(A1)')).toBe("'@SUM(A1)");
  expect(csvCell('+1 212 555 0100')).toBe('+1 212 555 0100');
});
