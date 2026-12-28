import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { expect, test } from 'vitest';
import { csvCell, parseCsv, readTable } from './tables';

const xlsx = async (rows: unknown[][]) => {
  const book = new ExcelJS.Workbook();
  book.addWorksheet('Leads').addRows(rows);
  return Buffer.from(await book.xlsx.writeBuffer({ useSharedStrings: true } as object));
};
/** Changes a file's own XML, as someone building a hostile file would. */
const edited = async (from: string, to: string, path = 'xl/worksheets/sheet1.xml') => {
  const zip = await JSZip.loadAsync(await xlsx([['Name'], ['Ada']]));
  const xml = (await zip.file(path)?.async('string')) ?? '';
  if (!xml.includes(from)) throw new Error(`${from} is not in ${path}`);
  zip.file(
    path,
    xml.replace(from, () => to),
  );
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
};
const csv = (text: string) => readTable(Buffer.from(text), 'a.csv');

test('CSV handles quotes, line breaks and blank lines', () => {
  expect(parseCsv('a,"b ""x"", y"\r\n\r\n"two\nlines", 3 "in"\n')).toEqual([
    ['a', 'b "x", y'],
    ['two\nlines', '3 "in"'],
  ]);
});

test('a small file that unpacks to a huge one is refused', async () => {
  const bomb = await edited('</worksheet>', `${' '.repeat(40_000_000)}</worksheet>`);
  expect(bomb.length).toBeLessThan(200_000);
  await expect(readTable(bomb, 'a.xlsx')).rejects.toThrow(/too large once opened/);
});

test('ranges of billions of cells are ignored, wherever they are named', async () => {
  const files = [
    await edited('</sheetData>', '</sheetData><mergeCells count="1"><mergeCell ref="A1:XFD1048576"/></mergeCells>'),
    await edited('<sheetData>', '<cols><col min="1" max="2000000000" width="9"/></cols><sheetData>'),
    await edited(
      '</sheets>',
      '</sheets><definedNames><definedName name="x">Leads!$A$1:$XFD$1048576</definedName></definedNames>',
      'xl/workbook.xml',
    ),
  ];
  for (const file of files) expect((await readTable(file, 'a.xlsx')).rows).toEqual([['Ada']]);
});

test('many cells can share one long text, and one text can have many runs', async () => {
  const long = 'x'.repeat(30_000);
  const started = performance.now();
  const same = await readTable(await xlsx([['Name'], ...Array.from({ length: 3000 }, () => [long])]), 'a.xlsx');
  expect(same.rows).toHaveLength(3000);
  const rich = await xlsx([['Name'], [{ richText: [{ text: long }, { text: long }] }]]);
  await expect(readTable(rich, 'a.xlsx')).rejects.toThrow(/characters/);
  const zip = await JSZip.loadAsync(await xlsx([['Name'], ['Ada']]));
  zip.file('xl/sharedStrings.xml', `<sst><si><t>Name</t></si><si>${'<r><t></t></r>'.repeat(50_000)}</si></sst>`);
  const cells = Array.from({ length: 5000 }, (_, i) => `<row r="${i + 2}"><c r="A${i + 2}" t="s"><v>1</v></c></row>`);
  const last = '<row r="6000"><c t="inlineStr"><is><t>Ada</t></is></c></row>';
  zip.file(
    'xl/worksheets/sheet1.xml',
    `<worksheet><sheetData><row r="1"><c t="s"><v>0</v></c></row>${cells.join('')}${last}</sheetData></worksheet>`,
  );
  const many = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  expect((await readTable(many, 'a.xlsx')).rows).toEqual([['Ada']]);
  expect(performance.now() - started).toBeLessThan(5_000);
});

test('cells far outside the limits are refused before anything is built', async () => {
  const far = (cell: string) => edited('</sheetData>', `${cell}</sheetData>`);
  await expect(readTable(await far('<row r="3"><c r="XFD3"><v>1</v></c></row>'), 'a.xlsx')).rejects.toThrow(/columns/);
  await expect(readTable(await far('<row r="1048576"><c><v>1</v></c></row>'), 'a.xlsx')).rejects.toThrow(/rows/);
});

test('Excel values keep their meaning', async () => {
  const when = new Date('2027-02-03T00:00:00Z');
  const cells = [
    'Ann & <Bo>',
    12.5,
    true,
    when,
    { formula: '1+1', result: 2 },
    null,
    { text: 'Site', hyperlink: 'https://x.example' },
  ];
  const table = await readTable(await xlsx([['a', 'b', 'c', 'd', 'e', 'f', 'g'], cells]), 'a.xlsx');
  expect(table.rows).toEqual([['Ann & <Bo>', '12.5', 'true', when.toISOString(), '2', '', 'Site']]);
});

test('row, column and cell limits', async () => {
  await expect(csv('a\n'.repeat(10_002))).rejects.toThrow(/10,000 rows/);
  await expect(csv(','.repeat(1_000_000))).rejects.toThrow(/100 columns/);
  await expect(csv(`${' '.repeat(9_000_000)}"`)).rejects.toThrow(/characters/);
  await expect(csv(' "'.repeat(4_000_000))).rejects.toThrow(/characters/);
  await expect(csv('\n'.repeat(5_000_000))).rejects.toThrow(/row of column names/);
  expect((await csv('Name,Name\nA')).columns).toEqual(['Name', 'Name (2)']);
});

test('text that a spreadsheet would run is made safe', () => {
  expect(csvCell('=1+1')).toBe("'=1+1");
  expect(csvCell('@SUM(A1)')).toBe("'@SUM(A1)");
  expect(csvCell('+1 212 555 0100')).toBe('+1 212 555 0100');
});
