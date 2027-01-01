import { titleFromQuestion } from './citations';

export interface NoteRequest {
  /** What the note is about, for searching the library. */
  topic: string;
  /** Empty when the topic only points back at the conversation ("a note on this"). */
  title: string;
}

const REQUEST = new RegExp(
  '^(?:(?:please|hey|ok|okay|now|then|and)[, ]+)*' +
  '(?:(?:can|could|would|will) you (?:please )?|i(?:\'d| would) like you to |i want you to )?' +
  '(?:create|write|make|draft|generate|compose|prepare|add|start|type)(?: up)?(?: me| us)? ' +
  '(?:(?:an?|another|some|new) (?:[\\w-]+ ){0,3}?notes?|notes)' +
  '(?: (?:on|about|covering|regarding|summari[sz]ing|explaining|titled|called|named)|:) *(.+)$',
  'is'
);
const POINTS_BACK = /^(?:this|that|it|these|those|the above|what you (?:just )?said|(?:this|that|your last|the last) (?:topic|answer|chat|conversation))$/i;

/**
 * "Create a note on Rome travel advice" → a note to write. Only plain instructions count: a question
 * about notes, or a note addressed to somebody, is answered in the chat as usual.
 */
export function parseNoteRequest(query: string): NoteRequest | null {
  const topic = REQUEST.exec(query.trim())?.[1]
    .replace(/[\s.?!]+$/, '')
    .replace(/,? (?:please|for me)$/i, '')
    .replace(/^["“”']([^"“”']+)["“”']$/, '$1')
    .trim();
  if (!topic) return null;
  return { topic, title: POINTS_BACK.test(topic) ? '' : noteTitle(topic) };
}

export function noteTitle(text: string): string {
  const t = titleFromQuestion(text.replace(/[[\]]/g, '').replace(/[\s.?!]+$/, ''), 60);
  return t ? t[0].toUpperCase() + t.slice(1) : 'Untitled note';
}

/** `title`, numbered if the notebook already has a note of that name, so links stay unambiguous. */
export function uniqueTitle(title: string, taken: string[]): string {
  const used = new Set(taken.map((t) => t.trim().toLowerCase()));
  if (!used.has(title.toLowerCase())) return title;
  let n = 2;
  while (used.has(`${title} ${n}`.toLowerCase())) n += 1;
  return `${title} ${n}`;
}

/** The answer as a note: under its own title, instead of any the model gave it. */
export function noteBody(title: string, answer: string): string {
  return `# ${title}\n\n${answer.trim().replace(/^# [^\n]*(?:\n+|$)/, '').trim()}\n`;
}
