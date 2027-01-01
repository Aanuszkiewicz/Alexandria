import { ContextUse } from '../types';

export interface ContextSummary {
  /** Share of the window in use, 0 to 1. */
  share: number;
  used: number;
  window: number;
  parts: Array<{ label: string; tokens: number }>;
}

/** What to show for an answer's context use. `window` is the current model's, if it's known. */
export function summarizeContext(use: ContextUse, window = use.window): ContextSummary {
  const estimates = [
    { label: 'Instructions', tokens: use.instructions },
    { label: 'Passages', tokens: use.sources },
    { label: 'Attachments', tokens: use.attachments },
    { label: 'Earlier messages', tokens: use.history },
    { label: 'Question', tokens: use.question },
  ];
  const estimated = estimates.reduce((n, p) => n + p.tokens, 0);
  // Once the model has counted the prompt, fit the estimated split to the real total.
  const scale = use.counted && estimated ? use.counted.prompt / estimated : 1;
  const parts = estimates.map((p) => ({ ...p, tokens: Math.round(p.tokens * scale) }));
  if (use.counted) parts.push({ label: 'Answer', tokens: use.counted.answer });
  const used = use.counted ? use.counted.prompt + use.counted.answer : estimated;
  return { used, window, share: window ? Math.min(1, used / window) : 0, parts: parts.filter((p) => p.tokens > 0) };
}

/** What the model didn't get to read, in a few words each. */
export function trimNotices(use: ContextUse): { history?: string; attachment?: string } {
  const n = use.messagesLeftOut;
  return {
    history: n > 0 ? `${n} older message${n === 1 ? '' : 's'} left out` : use.historyShortened ? 'Earlier messages shortened' : undefined,
    attachment: use.attachmentShortened ? 'Only the start of the attachment was read' : undefined,
  };
}

export const formatTokens = (n: number) => (n < 1000 ? String(n) : `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k`);
