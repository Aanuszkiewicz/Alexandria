import { describe, expect, it } from 'vitest';
import { citedIndices, remapCitations, stripCitations } from './citations';

describe('remapCitations', () => {
  const map = [21, 22, 23];
  it('maps, splits groups and expands ranges', () => {
    expect(remapCitations('A [1]. B [1, 3]. C [1-2].', map)).toBe('A [21]. B [21][23]. C [21][22].');
  });
  it('removes numbers that are not sources of this answer', () => {
    expect(remapCitations('Old [14]. Mixed [2, 14].', map)).toBe('Old. Mixed [22].');
  });
  it('leaves code, math, links and years alone', () => {
    const text = '`row[1]` and $x \\in [1, 3]$ and [1](https://e.com) in [1788]\n```\na[1] + a[2]\n```';
    expect(remapCitations(text, map)).toBe(text);
    expect(remapCitations('```\na[1]', map)).toBe('```\na[1]'); // still streaming
  });
  it('leaves text alone without sources', () => {
    expect(remapCitations('See [1]', [])).toBe('See [1]');
  });
});

it('stripCitations keeps known numbers and code', () => {
  expect(stripCitations('A [1]. B [2][9]. `c[3]` in 1889[4].', [2])).toBe('A. B [2]. `c[3]` in 1889.');
});

it('citedIndices ignores code', () => {
  expect(citedIndices('A [2] `x[5]` B [1][2]')).toEqual([2, 1]);
});
