import { describe, expect, it } from 'vitest';
import { AnswerCheck, ChatMessage } from '../types';
import { answerStatus, applyFix, claimText, dropMarks, MARK, markAnswer, markEdit, planCheck, sentences } from './answerCheck';

const raws = (s: string) => sentences(s).map((x) => x.raw);
/** Marks as readable text: {1:…}, -old-, +new+. */
const show = (s: string) => s.replace(/\uE000(\d+);/g, '{$1:').replaceAll(MARK.close, '}').replace(/\uE002d([^\uE003]*)\uE003/g, '-$1-').replace(/\uE002i([^\uE003]*)\uE003/g, '+$1+');

describe('finding sentences', () => {
  it('splits prose, lists and citations after the full stop', () => {
    expect(raws('It fell in 1453 [1][2]. Mehmed II led it.[3] Then it ended.\n\n## Title\n\n* **Date:** 29 May [1]\n1. One thing [2].\n> Quoted [1].')).toEqual([
      'It fell in 1453 [1][2].', 'Mehmed II led it.[3]', 'Then it ended.', '**Date:** 29 May [1]', 'One thing [2].', 'Quoted [1].',
    ]);
  });
  it('does not split at abbreviations, decimals or initials', () => {
    for (const s of ['Dr. Smith met J. R. Tolkien at St. Mary in the U.S. Army [1].', 'It is 3.5 km deep, i.e. Very deep [1].', 'It cost ca. 5 pounds [1].']) expect(raws(s)).toEqual([s]);
  });
  it('keeps bold and math that run over a full stop in one piece', () => {
    expect(raws('**One. Two** three [1].')).toEqual(['**One. Two** three [1].']);
    expect(raws('So $a. B$ holds [1].')).toEqual(['So $a. B$ holds [1].']);
  });
  it.each([
    ['The film cost $5 million [1]. It was shot in Rome [2]. It won an Oscar [3].', 3],
    ['*Oh! What a Lovely War* is a 1969 film [1].', 1],
    ['See [*Dr. X! Yes*](http://a.b/c) for more [1].', 1],
    ['It is _so! Very_ old [1]. Use snake_case names [2].', 2],
    ['The armistice was signed on Nov. 11, 1918 [1].', 1],
    ['Maj. John Smith and Adm. Nimitz led it [1].', 1],
    ['It is 2 * 3 [1]. It is six [2].', 2],
  ])('cuts only between sentences: %s', (text, n) => expect(sentences(text)).toHaveLength(n));
  it('takes tables without outer pipes for tables', () => {
    const p = planCheck('City | Age\n--- | ---\nRome | 2700 [1]\nParis | 2300 [1]\n\nRome is old [1].', [1]);
    expect(p.cited.map((s) => s.raw)).toEqual(['Rome is old [1].']);
    expect(p.uncited).toBe(2);
  });
  it('leaves out code and math blocks, and keeps exact positions', () => {
    const text = 'A b c d [1].\n```\nx [1]. Y\n```\n$$\na [1]\n$$\n- Last one here [2]';
    expect(raws(text)).toEqual(['A b c d [1].', 'Last one here [2]']);
    for (const s of sentences(text)) expect(text.slice(s.start, s.start + s.raw.length)).toBe(s.raw);
  });
  it('plans the cited ones and counts what it cannot check', () => {
    const p = planCheck('Here is what I found:\n\nRome is old [1]. Rome is also very large today. Why? Made up [9].\n\n| City | Age |\n| --- | --- |\n| Rome | 2700 [1] |', [1]);
    expect(p.cited.map((s) => s.raw)).toEqual(['Rome is old [1].']);
    expect(p.uncited).toBe(2); // the plain statement and the table row
  });
  it('leaves code alone in a claim', () => expect(claimText('Use `a[1]` on .NET [1] .')).toBe('Use `a[1]` on .NET.'));
  it('reads a claim without citations or bold', () => expect(claimText('**Date:** 29 May [1], 1453 [2].')).toBe('Date: 29 May, 1453.'));
});

describe('putting a correction back', () => {
  it.each([
    ['It fell in 1463 [1][2].', 'It fell in 1453.', 'It fell in 1453 [1][2].'],
    ['It fell in 1463. [1]', 'It fell in 1453.', 'It fell in 1453. [1]'],
    ['**Date:** 1463 [1]', 'Date: 1453', '**Date:** 1453 [1]'],
    ['Caused by *Y. pestis* [1], in 1350 [2].', 'Caused by Y. pestis, in 1348.', 'Caused by *Y. pestis*, in 1348 [1][2].'],
    ['It cost $5 [1].', 'It cost $6.', 'It cost $6 [1].'],
    ['It started with **art** [1].', 'It started in 1900 with art.', 'It started in 1900 with **art** [1].'],
    ['Of the two, **two** won [1].', 'Of the two, two lost.', 'Of the two, **two** lost [1].'],
    ['Read `a[3]` first [1].', 'Read `a[3]` last.', 'Read `a[3]` last [1].'],
    ['The .NET runtime came in 2003 [1].', 'The .NET runtime came in 2002.', 'The .NET runtime came in 2002 [1].'],
  ])('%s', (raw, fixed, want) => expect(applyFix(raw, fixed)).toBe(want));
});

describe('marking the answer', () => {
  it('marks only the words that changed', () => {
    expect(show(markEdit('It fell in 1463 [1].', 'It fell in 1453 [1].', true))).toBe('It fell in -1463- +1453+ [1].');
    expect(show(markEdit('Led by Paul III [1].', 'Led by Julius II [1].', true))).toBe('Led by -Paul III- +Julius II+ [1].');
    expect(show(markEdit('Led by Paul III [1].', 'Led by Julius II [1].', false))).toBe('Led by +Julius II+ [1].');
    expect(show(markEdit('It ran 90 days in Kent [1].', 'It ran 90 days [1].', false))).toBe('It ran 90 days [1].');
  });
  it('always leaves the new sentence intact', () => {
    for (const [a, b] of [['**A b:** c [1].', '**A x:** c d [1].'], ['*One* two [1]', 'Two *one* three [1]'], ['a', 'b c d'], ['$x$ is 1 [1]', '$x$ is 2 [1]']]) {
      expect(markEdit(a, b, false).replace(/\uE002[di]|\uE003/g, '')).toBe(b);
    }
  });
  it('shows nothing for a sentence that passed, and finds repeated ones in order', () => {
    const check: AnswerCheck = { state: 'running', uncited: 0, sentences: [{ text: 'Same [1].', verdict: 'ok' }, { text: 'Same [1].', verdict: 'checking' }] };
    expect(show(markAnswer('Same [1].\n\n- Same [1].', check))).toBe('Same [1].\n\n- {1:Same [1].}');
  });
  it('never lets a mark show as text', () => expect(dropMarks(`${MARK.open}0;a ${MARK.wordOpen}ib${MARK.wordClose}${MARK.close}`)).toBe('a b'));
  it('ignores marks that came with the text', () => expect(markAnswer('a\uE000b', undefined)).toBe('ab'));
});

describe('the status', () => {
  const check = (verdicts: string, more: Partial<AnswerCheck> = {}): Partial<ChatMessage> => ({
    check: { state: 'done', uncited: 0, sentences: [...verdicts].map((v, i) => ({ text: `${i}`, verdict: ({ o: 'ok', f: 'fixed', u: 'uncertain', p: 'pending' } as const)[v as 'o'] })), ...more },
  });
  const at = (attachments: number) => ({ context: { attachments } as any });
  it.each<[string, Partial<ChatMessage>, string, string]>([
    ['all match', check('ooo'), 'green', '3 cited sentences match their sources'],
    ['one', check('o'), 'green', '1 cited sentence matches its source'],
    ['corrected', check('ofo'), 'blue', 'Corrected 1 of 3 to match its source'],
    ['uncertain wins', check('ofu'), 'amber', '1 of 3 uncertain, 1 corrected'],
    ['some uncited', check('ooo', { uncited: 2 }), 'green', '3 match, 2 without a source'],
    ['mostly uncited', check('o', { uncited: 3 }), 'gray', '1 matches, 3 without a source'],
    ['running', check('opp', { state: 'running' }), 'running', 'Checking against sources… 2 of 3'],
    ['stopped', check('opp', { state: 'stopped' }), 'gray', 'Stopped after 1 of 3'],
    ['stopped after a find', check('upp', { state: 'stopped' }), 'amber', '1 of 3 uncertain, 2 not checked'],
    ['failed', check('pp', { state: 'failed' }), 'gray', 'Couldn’t check'],
    ['off', check('pp', { state: 'off' }), 'gray', 'Not checked'],
    ['another model', check('pp', { state: 'unsupported' }), 'gray', 'Not checked'],
    ['older answer', {}, 'gray', 'Not checked'],
    ['model mode', { mode: 'direct' }, 'gray', 'From the model’s knowledge, not checked'],
    ['no match', { noMatches: true }, 'gray', 'From the model’s knowledge, not checked'],
    ['attachment in model mode', { mode: 'direct', ...at(50) }, 'gray', 'From your attachment, not checked'],
    ['attachment', { noMatches: true, ...at(50) }, 'gray', 'From your attachment, not checked'],
  ])('%s', (_, m, tone, label) => expect(answerStatus({ mode: 'grounded', ...m } as ChatMessage)).toMatchObject({ tone, label }));
});
