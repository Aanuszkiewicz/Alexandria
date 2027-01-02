import { CitationEvidence } from '../types';

/** Code and math, where [1] is an index or an interval and not a citation. */
export const LITERAL = /(```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)|`[^`\n]+`|\$\$[\s\S]*?(?:\$\$|$)|\$(?!\s)(?:\\.|[^\\$\n])+?(?<!\s)\$(?!\d))/;

export const outsideCode = (text: string, fn: (part: string) => string) => text.split(LITERAL).map((p, i) => (i % 2 ? p : fn(p))).join('');

/** Remove citations, except the `known` ones. */
export function stripCitations(text: string, known: number[] = []): string {
  return outsideCode(text, (part) => part.replace(/ ?(?<!\[)\[(\d{1,3})\](?![\](])/g, (m, n: string) => (known.includes(Number(n)) ? m : '')));
}

/**
 * The model cites sources as [1]..[n] in the order they were given. The app keeps one
 * notebook-wide registry, so local number k is rewritten to `map[k - 1]`.
 * Also normalises "[1, 3]" and "[1-2]" into "[1][3]" / "[1][2]". A number that isn't one of this
 * answer's sources is removed: it would open some unrelated passage.
 */
export function remapCitations(text: string, map: number[]): string {
  const count = map.length;
  if (!text || !count) return text;
  return outsideCode(text, (part) => part.replace(/( ?)(?<!\[)\[(\d+(?:\s*[,–-]\s*\d+)*)\](?!\]|\()/g, (match, space: string, inner: string) => {
    const nums: number[] = [];
    for (const part of inner.split(/\s*,\s*/)) {
      const range = part.split(/\s*[–-]\s*/).map((n) => parseInt(n, 10));
      if (range.length === 2 && range[0] <= range[1] && range[1] - range[0] < 10) {
        for (let i = range[0]; i <= range[1]; i++) nums.push(i);
      } else {
        nums.push(range[0]);
      }
    }
    if (nums.some((n) => !Number.isFinite(n) || n < 1 || n > 999)) return match; // "[0, 1]", "[1788]"
    const real = nums.filter((n) => n <= count);
    return real.length ? space + [...new Set(real.map((n) => map[n - 1]))].map((g) => `[${g}]`).join('') : '';
  }));
}

/** Citation numbers used in a text, in order of first appearance. */
export function citedIndices(text: string): number[] {
  const seen: number[] = [];
  const prose = text.split(LITERAL).filter((_, i) => i % 2 === 0).join(' ');
  for (const m of prose.matchAll(/(?<!\[)\[(\d+)\](?!\]|\()/g)) {
    const n = parseInt(m[1], 10);
    if (!seen.includes(n)) seen.push(n);
  }
  return seen;
}

/**
 * Give each retrieved passage a notebook-wide number, reusing the existing number when the same
 * passage was cited before. Returns the numbered passages and only the new registry entries.
 */
export function registerPassages(
  registry: Record<number, CitationEvidence>,
  passages: CitationEvidence[]
): { numbered: CitationEvidence[]; added: CitationEvidence[] } {
  // Keyed by text as well: another library can hold a different passage under the same id.
  const key = (e: CitationEvidence) => `${e.chunkId}\n${e.text}`;
  const byChunk = new Map(Object.values(registry).map((e) => [key(e), e.index]));
  let next = nextCitationIndex(registry);
  const added: CitationEvidence[] = [];
  const numbered = passages.map((p) => {
    const existing = byChunk.get(key(p));
    if (existing !== undefined) return { ...p, index: existing };
    const entry = { ...p, index: next++ };
    byChunk.set(key(p), entry.index);
    added.push(entry);
    return entry;
  });
  return { numbered, added };
}

export function nextCitationIndex(registry: Record<number, CitationEvidence>): number {
  const keys = Object.keys(registry).map(Number);
  return keys.length ? Math.max(...keys) + 1 : 1;
}

/**
 * Pull reasoning out of an answer for runners that leave <think> inline. Also handles the
 * DeepSeek-R1 case where the opening tag lives in the prompt and only "</think>" appears.
 */
export function splitThinking(text: string): { reasoning: string; answer: string } {
  if (!text) return { reasoning: '', answer: '' };
  const open = text.indexOf('<think>');
  const close = text.indexOf('</think>');
  if (open !== -1) {
    if (close === -1) return { reasoning: text.slice(open + 7), answer: text.slice(0, open) };
    return {
      reasoning: text.slice(open + 7, close),
      answer: (text.slice(0, open) + text.slice(close + 8)).trimStart(),
    };
  }
  if (close !== -1) return { reasoning: text.slice(0, close), answer: text.slice(close + 8).trimStart() };
  return { reasoning: '', answer: text };
}

/** Trim a question into a short thread title on a word boundary. */
export function titleFromQuestion(q: string, max = 42): string {
  const clean = q.replace(/\s+/g, ' ').replace(/\[\[|\]\]/g, '').trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max);
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.5 ? cut.slice(0, space) : cut).replace(/[,.;:!?-]+$/, '')}…`;
}
