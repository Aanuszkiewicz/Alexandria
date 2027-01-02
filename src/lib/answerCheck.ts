import { AnswerCheck, ChatMessage } from '../types';
import { LITERAL, outsideCode } from './citations';

/**
 * The second pass over a finished answer: which sentences cite a source, and how a corrected one
 * goes back into the answer. The model's side is `src-tauri/src/generation/audit.rs`.
 */

export interface Sentence {
  /** Exactly as it stands in the answer, without the list marker. */
  raw: string;
  start: number;
  /** Citation numbers in it, which are notebook-wide. */
  cites: number[];
  /** Table rows can't be checked as a sentence. */
  table?: boolean;
}

const CITE = /(?<!\[)\[(\d{1,4})\](?![\](:])/g;
const CITES_AFTER = String.raw`(?:\s?\[\d{1,4}\](?![\](:]))*`;
/** An end mark, closing quotes and brackets, and any citations that follow it. */
const SENTENCE_END = new RegExp(String.raw`[.!?]["'”’)*_]*${CITES_AFTER}(?=\s+["'“‘(*_]*[\p{Lu}\p{N}$])`, 'gu');
const ABBREVIATION = /(?:^|[\s("'“])(?:\p{Lu}|Mr|Mrs|Ms|Dr|Prof|St|Mt|Ft|Gen|Maj|Adm|Col|Cdr|Brig|Lt|Sgt|Capt|Rev|Hon|Pres|Sen|Rep|Gov|Jr|Sr|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec|Inc|Ltd|Co|Corp|Bros|Dept|Ave|vs|cf|viz|No|Nos|Op|Vol|Ed|Eds|Fig|Ch|pp?|ca?|approx|e\.g|i\.e|etc|al|(?:\p{Lu}\.)+\p{Lu})$/u;
const LIST_MARKER = /^\s*(?:>\s*)*(?:(?:[-*+•]|\d{1,3}[.)])\s+)?(?:\[[ x]\]\s+)?/;
const TABLE_RULE = /^\s*(?:\|\s*:?-+:?\s*\|?|\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)+\|?)\s*$/;
const count = (s: string, mark: string | RegExp) => s.split(mark).length - 1;

/** The same text with code, math and links blanked out, so that nothing inside them is taken for a
 *  full stop, a citation or a mark. Every position stays the same. */
const blank = (s: string) => s.replace(new RegExp(`${LITERAL.source}|!?\\[\\[?[^\\[\\]\\n]*\\]?\\](?:\\([^)\\s]*\\))`, 'g'), (m) => 'X'.repeat(m.length));

/** Whether cutting here leaves no bold or italics open. Takes blanked text. */
function balanced(s: string): boolean {
  const single = s.replace(/\*\*/g, '').replace(/(?<=\s)\*(?=\s)/g, '');
  return count(s, '**') % 2 === 0 && count(single, '*') % 2 === 0 && count(s, /(?<![\p{L}\p{N}_])_|_(?![\p{L}\p{N}_])/u) % 2 === 0;
}

const citesIn = (s: string) => [...new Set([...blank(s).matchAll(CITE)].map((m) => Number(m[1])))];
/** Without citations, or the space one left before a mark. */
const uncite = (s: string) => outsideCode(s, (part) => part.replace(CITE, '').replace(/[ \t]+([.,;:!?])(?=$|[\s"'”’)*_])/g, '$1').replace(/\s{2,}/g, ' ')).trim();

function splitLine(line: string): Array<{ raw: string; start: number }> {
  const out: Array<{ raw: string; start: number }> = [];
  let from = LIST_MARKER.exec(line)?.[0].length ?? 0;
  const push = (to: number) => {
    const piece = line.slice(from, to);
    const raw = piece.trim();
    if (raw) out.push({ raw, start: from + piece.indexOf(raw) });
    from = to;
  };
  const flat = blank(line);
  for (const m of flat.matchAll(SENTENCE_END)) {
    if (m.index < from || (m[0][0] === '.' && ABBREVIATION.test(flat.slice(0, m.index)))) continue;
    const end = m.index + m[0].length;
    if (balanced(flat.slice(from, end))) push(end);
  }
  push(line.length);
  return out;
}

/** Every sentence or list item of an answer that says something, in order. */
export function sentences(answer: string): Sentence[] {
  const out: Sentence[] = [];
  let at = 0;
  let fence = '';
  let table = false;
  const lines = answer.split('\n');
  lines.forEach((line, i) => {
    const start = at;
    at += line.length + 1;
    const mark = /^\s*(```|~~~|\$\$)/.exec(line)?.[1];
    if (fence) { if (line.includes(fence)) fence = ''; return; }
    if (mark) { if (count(line, mark) < 2) fence = mark; return; }
    // A table runs from the line under its header to the next blank one, with or without outer
    // pipes. The header and that line say nothing by themselves.
    if (!line.trim()) { table = false; return; }
    if (TABLE_RULE.test(line)) { table = true; return; }
    if (line.includes('|') && TABLE_RULE.test(lines[i + 1] ?? '')) return;
    if (table || /^\s*\|/.test(line)) { out.push({ raw: line.trim(), start: start + line.search(/\S/), cites: citesIn(line), table: true }); return; }
    if (/^\s*(#{1,6}\s|[-*_]{3,}\s*$)/.test(line)) return;
    for (const s of splitLine(line)) out.push({ raw: s.raw, start: start + s.start, cites: citesIn(s.raw) });
  });
  return out;
}

/** A sentence as the checker reads it: no citations, no bold. */
export const claimText = (raw: string) => outsideCode(uncite(raw), (part) => part.replace(/\*\*|__/g, ''));

/** Whether an uncited sentence states something, rather than asking, introducing or trailing off. */
const states = (s: Sentence) => !/[:?]["'”’)*_]*$/.test(s.raw) && claimText(s.raw).split(/\s+/).length >= 4;

/** What the pass will check, and how many statements it can't. */
export function planCheck(answer: string, known: number[]): { cited: Sentence[]; uncited: number } {
  const all = sentences(answer).map((s) => ({ ...s, cites: s.cites.filter((n) => known.includes(n)) }));
  const cited = all.filter((s) => s.cites.length && !s.table && claimText(s.raw));
  return { cited, uncited: all.filter((s) => s.table || (!s.cites.length && states(s))).length };
}

/** Put the formatting and citations of `raw` back on its corrected text. */
export function applyFix(raw: string, fixed: string): string {
  let text = uncite(fixed.replace(/\s+/g, ' '));
  for (const [mark, re] of [['**', /\*\*([^*]+)\*\*/g], ['*', /(?<!\*)\*([^*]+)\*(?!\*)/g]] as const) {
    if (mark === '*' ? /(?<!\*)\*(?!\*)/.test(text) : text.includes(mark)) continue; // the model kept it
    for (const m of raw.matchAll(re)) {
      const inner = uncite(m[1]);
      if (!inner) continue;
      // Whole words only, and of several the one closest to where it stood.
      const word = new RegExp(`(?<![\\p{L}\\p{N}])${inner.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'gu');
      const was = claimText(raw.slice(0, m.index)).length / claimText(raw).length;
      const at = [...text.matchAll(word)].map((x) => x.index).sort((a, b) => Math.abs(a / text.length - was) - Math.abs(b / text.length - was))[0];
      if (at !== undefined) text = `${text.slice(0, at)}${mark}${inner}${mark}${text.slice(at + inner.length)}`;
    }
  }
  const cites = citesIn(raw).map((n) => `[${n}]`).join('');
  if (new RegExp(String.raw`[.!?]["'”’)*_]*\s?\[\d{1,4}\]${CITES_AFTER}$`).test(raw)) return `${text} ${cites}`;
  const end = /[.!?]["'”’)]*$/.exec(text);
  return end ? `${text.slice(0, end.index)} ${cites}${end[0]}` : `${text} ${cites}`;
}

/** Where each checked sentence stands in the answer; -1 if it isn't there. */
export function locate(answer: string, check: AnswerCheck): number[] {
  let from = 0;
  return check.sentences.map((s) => {
    const at = answer.indexOf(s.text, from);
    if (at >= 0) from = at + s.text.length;
    return at;
  });
}

// ---------------------------------------------------------------- marks in the rendered answer
// The answer is Markdown, so marks travel inside it as private-use characters, which the renderer
// (MarkdownMathView) turns into elements.
/** Marks that couldn't be read as a pair, so that none ever shows as text. */
export const dropMarks = (s: string) => s.replace(/\uE000\d+;|\uE002[di]|[\uE000-\uE003]/g, '');
export const MARK = { open: '\uE000', close: '\uE001', wordOpen: '\uE002', wordClose: '\uE003' };
const STRAY = /[\uE000-\uE003]/g;

const WORDS = /\[\d{1,4}\]|\s+|[\p{L}\p{N}]+(?:[.,'’:/-][\p{L}\p{N}]+)*|./gu;
const isCite = (w: string) => /^\[\d+\]$/.test(w);

/** `to`, with the words that are new marked `i` and the ones they replaced marked `d` before them. */
export function markEdit(from: string, to: string, withOld: boolean): string {
  const plain = (s: string) => !/[$`]|\[\[|\]\(/.test(s);
  if (!plain(from) || !plain(to)) return to;
  // Emphasis marks would end up split between old and new.
  const a = (from.replace(/\*+/g, '').match(WORDS) ?? []).filter((w) => !isCite(w));
  const b = to.match(WORDS) ?? [];
  const same = (x: string, y: string) => x === y || (/^\s+$/.test(x) && /^\s+$/.test(y));
  const skip = (w: string) => isCite(w) || w === '*';
  const len = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) {
    len[i][j] = skip(b[j]) ? len[i][j + 1] : same(a[i], b[j]) ? len[i + 1][j + 1] + 1 : Math.max(len[i + 1][j], len[i][j + 1]);
  }
  let out = '', old = '', fresh = '', i = 0, j = 0;
  const wrap = (kind: 'd' | 'i', s: string) => s.replace(/^(\s*)([\s\S]*?)(\s*)$/, (_, l, m, r) => (m ? `${l}${MARK.wordOpen}${kind}${m}${MARK.wordClose}${r}` : s));
  const flush = () => {
    if (withOld && old.trim()) out += `${wrap('d', old)}${fresh && !/\s$/.test(old) ? ' ' : ''}`;
    out += wrap('i', fresh);
    old = fresh = '';
  };
  while (i < a.length || j < b.length) {
    if (j < b.length && skip(b[j])) { flush(); out += b[j++]; continue; }
    if (i < a.length && j < b.length && same(a[i], b[j])) {
      // A lone space between two changed words belongs to the change.
      const gap = /^\s+$/.test(b[j]) && (old || fresh) && i + 1 < a.length && j + 1 < b.length && !skip(b[j + 1]) && !same(a[i + 1], b[j + 1]);
      if (gap) { old += a[i]; fresh += b[j]; } else { flush(); out += b[j]; }
      i++; j++;
    } else if (i < a.length && (j >= b.length || len[i + 1][j] >= len[i][j + 1])) old += a[i++];
    else fresh += b[j++];
  }
  flush();
  return out;
}

/** The answer with its checked sentences marked for the renderer. */
export function markAnswer(answer: string, check: AnswerCheck | undefined): string {
  const clean = answer.replace(STRAY, '');
  if (!check || clean !== answer) return clean;
  const at = locate(answer, check);
  let out = '';
  let from = 0;
  check.sentences.forEach((s, i) => {
    if (at[i] < 0 || s.verdict === 'pending' || s.verdict === 'ok') return;
    const text = s.verdict === 'fixed' && s.original ? markEdit(s.original, s.text, check.swapping === i) : s.text;
    out += `${answer.slice(from, at[i])}${MARK.open}${i};${text}${MARK.close}`;
    from = at[i] + s.text.length;
  });
  return out + answer.slice(from);
}

// ---------------------------------------------------------------- the status under an answer
export interface AnswerStatus {
  tone: 'green' | 'blue' | 'amber' | 'gray' | 'running';
  label: string;
  /** One sentence on what that means. */
  tip: string;
}

/** What is known about a finished answer. Never says "true": only whether its sources say it. */
export function answerStatus(m: ChatMessage): AnswerStatus {
  const gray = (label: string, tip: string): AnswerStatus => ({ tone: 'gray', label, tip });
  const attached = !!m.context?.attachments;
  if (!attached && (m.mode === 'direct' || m.noMatches)) {
    return gray('From the model’s knowledge, not checked', m.noMatches ? 'Nothing in your sources matched, so there was nothing to check this against.' : 'Library is off for this answer, so there was nothing to check it against.');
  }
  const check = m.check;
  const list = check?.sentences ?? [];
  const n = list.length;
  if (!n) {
    if (attached) return gray('From your attachment, not checked', 'Only sentences that cite a source can be checked.');
    return gray('Not checked', check ? 'No sentence in this answer cites a source.' : 'This answer wasn’t checked against its sources.');
  }
  const of = (v: string) => list.filter((s) => s.verdict === v).length;
  const ok = of('ok'), fixed = of('fixed'), uncertain = of('uncertain');
  const seen = ok + fixed + uncertain;
  const bare = check!.uncited;
  const tail = bare ? `, ${bare} without a source` : '';
  if (check!.state === 'running') {
    return { tone: 'running', label: `Checking against sources… ${Math.min(seen + 1, n)} of ${n}`, tip: 'Reading each cited sentence against the passage it cites.' };
  }
  const partly = check!.state === 'done' ? '' : `, ${n - seen} not checked`;
  if (uncertain) {
    return { tone: 'amber', label: `${uncertain} of ${n} uncertain${fixed ? `, ${fixed} corrected` : ''}${partly || tail}`, tip: 'The cited passage may not say what the underlined sentence says.' };
  }
  if (fixed) {
    return { tone: 'blue', label: `Corrected ${fixed} of ${n} to match ${fixed === 1 ? 'its source' : 'their sources'}${partly || tail}`, tip: 'Hover over the underlined words to see what they replaced.' };
  }
  if (check!.state === 'off') return gray('Not checked', 'Checking answers is turned off in Settings.');
  if (check!.state === 'unsupported') return gray('Not checked', 'So far only Qwen3.5 9B can check answers.');
  if (check!.state === 'failed') return gray('Couldn’t check', 'The check didn’t finish. The answer is as the model wrote it.');
  if (check!.state === 'stopped') return gray(seen ? `Stopped after ${seen} of ${n}` : 'Not checked', 'The check was stopped before it finished.');
  if (bare >= n) return gray(`${n} match${n === 1 ? 'es' : ''}, ${bare} without a source`, 'Much of this answer cites nothing, so it couldn’t be checked.');
  return {
    tone: 'green',
    label: bare ? `${n} match${n === 1 ? 'es' : ''}${tail}` : `${n} cited sentence${n === 1 ? ' matches its source' : 's match their sources'}`,
    tip: 'The cited passages say what these sentences say. That doesn’t make a source right.',
  };
}
