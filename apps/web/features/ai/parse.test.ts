import { expect, test } from 'vitest';
import { parseAnswer } from './parse';

const id = '0b0e7d0c-1111-4222-8333-444455556666';
test('reads links, bold text and lists', () => {
  expect(parseAnswer(`**Now:** call [[lead:${id}|Ana]]\n\n- one\n- **two [[deal:${id}|D]]**`)).toEqual([
    {
      type: 'text',
      lines: [[{ text: 'Now:', isBold: true }, { text: ' call ' }, { text: 'Ana', href: `/leads/${id}` }]],
    },
    {
      type: 'list',
      lines: [
        [{ text: 'one' }],
        [
          { text: 'two ', isBold: true },
          { text: 'D', href: `/deals/${id}` },
        ],
      ],
    },
  ]);
});
test('leaves everything else as text, and hides a link that is still being written', () => {
  expect(parseAnswer('<img src=x> [a](https://x.example) [[lead:../x|y]]')).toEqual([
    { type: 'text', lines: [[{ text: '<img src=x> [a](https://x.example) [[lead:../x|y]]' }]] },
  ]);
  expect(parseAnswer(`See [[lead:${id}|An`)).toEqual([{ type: 'text', lines: [[{ text: 'See ' }]] }]);
});
