// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  searchCorpus: vi.fn(), streamChat: vi.fn(), cancelGeneration: vi.fn(), saveThread: vi.fn(async () => {}), setSetting: vi.fn(async () => {}),
}));
vi.mock('../services/tauri', () => ({ api }));
import { chatStore } from './chatStore';

const passage = { index: 1, chunkId: 'c1', articleTitle: 'Rome', sectionPath: '', text: 'Rome is old.' };
const ask = (query: string, regenerate = false) =>
  chatStore.send({ notebookId: 'nb', query, grounded: true, think: false, pinTitles: [], onlyMySources: false, regenerate });
const thread = () => chatStore.get().threads[chatStore.get().activeId!];
const last = () => thread().messages[thread().messages.length - 1];
const answers = (text: string, more?: (h: any) => void, result = {}) =>
  api.streamChat.mockImplementationOnce(async (_req: any, h: any) => { h.onToken(text); more?.(h); return result; });
const saveNote = vi.fn(async (_nb: string, title: string, _md: string) => ({ id: 'n1', title, savedAt: 't' }));

beforeEach(() => {
  vi.clearAllMocks();
  saveNote.mockImplementation(async (_nb, title) => ({ id: 'n1', title, savedAt: 't' }));
  api.searchCorpus.mockResolvedValue([passage]);
  chatStore.saveNote = saveNote;
  chatStore.open(null);
});

describe('asking for a note', () => {
  it('searches for the topic and saves the answer with its citations', async () => {
    answers('## Tips\n\nGo early [1]. Made up [7].');
    await ask('Create a note on Rome travel advice');
    expect(api.searchCorpus.mock.calls[0][0]).toBe('Rome travel advice');
    expect(api.streamChat.mock.calls[0][0]).toMatchObject({ asNote: true, query: 'Create a note on Rome travel advice' });
    expect(saveNote).toHaveBeenCalledExactlyOnceWith('nb', 'Rome travel advice', '## Tips\n\nGo early [1]. Made up.', undefined);
    expect(last().note).toEqual({ id: 'n1', title: 'Rome travel advice', savedAt: 't', requested: true });
    expect(chatStore.get().running).toEqual({});
  });

  it('never makes one from an ordinary question', async () => {
    answers('Rome is old [1].');
    await ask('How do I write a note about Rome?');
    expect(api.streamChat.mock.calls[0][0].asNote).toBe(false);
    expect(saveNote).not.toHaveBeenCalled();
  });

  it.each([
    ['cut short', () => answers('Half', (h) => h.onCutShort())],
    ['failed', () => answers('Half', undefined, { error: 'engine died' })],
    ['stopped', () => answers('Half', () => chatStore.stop(chatStore.get().activeId!))],
  ])('keeps an answer that was %s in the chat', async (_, arrange) => {
    arrange();
    await ask('Create a note on Rome');
    expect(saveNote).not.toHaveBeenCalled();
    expect(last()).toMatchObject({ content: 'Half', isStreaming: false });
    expect(last().note).toBeUndefined();
  });

  it('keeps the answer in the chat when saving fails', async () => {
    saveNote.mockRejectedValueOnce(new Error('disk full'));
    vi.spyOn(console, 'error').mockImplementationOnce(() => {});
    answers('Text');
    await ask('Create a note on Rome');
    expect(last()).toMatchObject({ content: 'Text', isStreaming: false });
    expect(last().note).toBeUndefined();
    expect(chatStore.get().running).toEqual({});
  });

  it('names "a note on this" after the question before it', async () => {
    answers('Long ago [1].');
    await ask('When was Rome founded?');
    answers('Founded long ago [1].');
    await ask('Create a note on this');
    expect(api.searchCorpus.mock.calls[1][0]).toContain('When was Rome founded?');
    expect(saveNote.mock.calls[0][1]).toBe('When was Rome founded');
  });
});

describe('notes that lean on the chat', () => {
  it('searches with the question before when the topic needs it', async () => {
    answers('Because.');
    await ask('Why did the Punic Wars start?');
    answers('Text');
    await ask('Create a note on its causes');
    expect(api.searchCorpus.mock.calls[1][0]).toBe('Why did the Punic Wars start? its causes');
  });

  it('takes "this" to mean what is attached', async () => {
    answers('Long ago.');
    await ask('When was Rome founded?');
    chatStore.setAttachments(thread().id, () => [{ id: 'd1', kind: 'note', title: 'Hive trial', content: 'Bees.' } as any]);
    answers('About bees.');
    await ask('Create a note on this');
    expect(api.searchCorpus.mock.calls[1][0]).toBe('Hive trial');
    expect(saveNote.mock.calls[0][1]).toBe('Hive trial');
  });
});

describe('regenerating a note', () => {
  const again = () => ask('Create a note on Rome', true);
  beforeEach(async () => { answers('First'); await ask('Create a note on Rome'); });

  it('offers the old note for replacing', async () => {
    answers('Second');
    await again();
    expect(saveNote.mock.calls[1]).toEqual(['nb', 'Rome', 'Second', expect.objectContaining({ id: 'n1', savedAt: 't' })]);
    expect(last().note?.requested).toBe(true);
  });

  it('keeps the old note within reach when the new answer fails', async () => {
    answers('Half', (h) => h.onCutShort());
    await again();
    expect(saveNote).toHaveBeenCalledTimes(1);
    expect(last()).toMatchObject({ content: 'Half', note: { id: 'n1', requested: false } });
  });
});

it('makes one note from a double click', async () => {
  answers('Rome is old.');
  await ask('Tell me about Rome');
  await Promise.all([chatStore.makeNote(thread().id, last().id), chatStore.makeNote(thread().id, last().id)]);
  expect(saveNote).toHaveBeenCalledTimes(1);
  await chatStore.renameNote('n1', 'Trip');
  expect(last().note?.title).toBe('Trip');
});

it('makes a note from any answer, and shows the answer again when it is undone', async () => {
  answers('Rome is old [1].');
  await ask('Tell me about Rome');
  await chatStore.makeNote(thread().id, last().id);
  expect(last().note).toMatchObject({ title: 'Tell me about Rome', requested: false });
  await chatStore.forgetNote('n1');
  expect(last().note).toBeUndefined();
  expect(last().content).toBe('Rome is old [1].');
});

it('keeps context use with the answer, with the real counts once known', async () => {
  const use = { window: 100, reserved: 10, instructions: 1, sources: 1, attachments: 0, history: 0, question: 1, messagesLeftOut: 2, historyShortened: false, attachmentShortened: false };
  answers('Hi', (h) => { h.onContext(use); h.onUsage({ prompt: 5, answer: 1 }); });
  await ask('Tell me about Rome');
  expect(last().context).toEqual({ ...use, counted: { prompt: 5, answer: 1 } });
});
