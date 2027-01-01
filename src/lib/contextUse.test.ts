import { describe, expect, it } from 'vitest';
import { ContextUse } from '../types';
import { formatTokens, summarizeContext, trimNotices } from './contextUse';

const use: ContextUse = {
  window: 16000, reserved: 2000, instructions: 1000, sources: 2000, attachments: 0, history: 1000, question: 0,
  messagesLeftOut: 0, historyShortened: false, attachmentShortened: false,
};

describe('summarizeContext', () => {
  it('uses the estimates until the model has counted', () => {
    const s = summarizeContext(use);
    expect(s.used).toBe(4000);
    expect(s.share).toBe(0.25);
    expect(s.parts.map((p) => p.label)).toEqual(['Instructions', 'Passages', 'Earlier messages']);
  });

  it('fits the split to the real counts and adds the answer', () => {
    const s = summarizeContext({ ...use, counted: { prompt: 2000, answer: 500 } });
    expect(s.used).toBe(2500);
    expect(s.parts.reduce((n, p) => n + p.tokens, 0)).toBe(2500);
  });

  it('measures against the current model and never passes full', () => {
    expect(summarizeContext(use, 32000).share).toBe(0.125);
    expect(summarizeContext(use, 2000).share).toBe(1);
  });
});

describe('trimNotices', () => {
  it('says nothing when everything fitted', () => {
    expect(trimNotices(use)).toEqual({ history: undefined, attachment: undefined });
  });

  it('names what was left out', () => {
    expect(trimNotices({ ...use, messagesLeftOut: 1, attachmentShortened: true }))
      .toEqual({ history: '1 older message left out', attachment: 'Only the start of the attachment was read' });
    expect(trimNotices({ ...use, historyShortened: true }).history).toBe('Earlier messages shortened');
  });
});

it('formats token counts', () => {
  expect([950, 2000, 11540].map(formatTokens)).toEqual(['950', '2k', '11.5k']);
});
