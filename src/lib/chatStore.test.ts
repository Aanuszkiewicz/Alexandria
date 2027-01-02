// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  searchCorpus: vi.fn(), streamChat: vi.fn(), cancelGeneration: vi.fn(), saveThread: vi.fn(async () => {}), setSetting: vi.fn(async () => {}),
  getSetting: vi.fn(async (): Promise<string | null> => 'off'), checkSentence: vi.fn(), fixSentence: vi.fn(),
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

describe('checking an answer', () => {
  const settled = () => vi.waitFor(() => expect(last().check?.state).not.toBe('running'));
  beforeEach(() => { api.getSetting.mockResolvedValue(null); api.checkSentence.mockReset(); api.fixSentence.mockReset(); });

  it('corrects what the source contradicts, keeps the citation, and can be undone', async () => {
    api.checkSentence.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    api.fixSentence.mockResolvedValueOnce('Rome fell in 476.');
    answers('Rome is old [1]. Rome fell in 467 [1].');
    await ask('Tell me about Rome');
    expect(chatStore.get().running).toEqual({}); // the chat is free while the pass runs
    await settled();
    expect(api.checkSentence.mock.calls[1].slice(1)).toEqual(['Rome fell in 467.', [expect.objectContaining({ chunkId: 'c1' })]]);
    expect(last().content).toMatch(/^Rome is old \[\d\]\. Rome fell in 476 \[\d\]\.$/);
    expect(last().check?.sentences.map((s) => s.verdict)).toEqual(['ok', 'fixed']);
    await chatStore.undoFix(thread().id, last().id, 1);
    expect(last().content).toContain('fell in 467 [');
    expect(last().check?.sentences[1]).toMatchObject({ verdict: 'uncertain' });
  });

  it('only marks what it cannot correct', async () => {
    api.checkSentence.mockResolvedValue(false);
    api.fixSentence.mockResolvedValue(null);
    answers('Rome is old [1].');
    await ask('How old is Rome?');
    await settled();
    expect(last().content).toMatch(/^Rome is old \[\d\]\.$/);
    expect(last().check?.sentences[0].verdict).toBe('uncertain');
  });

  it('saves a requested note after the pass, with the corrected text', async () => {
    api.checkSentence.mockResolvedValue(false);
    api.fixSentence.mockResolvedValue('Rome is ancient.');
    answers('Rome is new [1].');
    await ask('Create a note on Rome');
    expect(saveNote.mock.calls[0][2]).toMatch(/^Rome is ancient \[\d\]\.$/);
  });

  it('makes one note when New note is pressed during the pass', async () => {
    api.checkSentence.mockImplementationOnce(async () => { await chatStore.makeNote(thread().id, last().id); return true; });
    answers('Rome is old [1].');
    await ask('Create a note on Rome');
    expect(saveNote).toHaveBeenCalledTimes(1);
  });

  it('still saves the note when the pass is stopped', async () => {
    api.checkSentence.mockImplementationOnce(async () => { chatStore.stop(thread().id); throw 'stopped'; });
    answers('Rome is old [1]. Rome is big [1].');
    await ask('Create a note on Rome');
    expect(api.checkSentence).toHaveBeenCalledTimes(1);
    expect(api.cancelGeneration).toHaveBeenCalledWith(`${last().id}:check`);
    expect(last()).toMatchObject({ check: { state: 'stopped' }, note: { id: 'n1' } });
  });

  it.each([['unsupported', 'unsupported'], ['engine died', 'failed']])('leaves the answer alone after "%s"', async (error, state) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    api.checkSentence.mockRejectedValue(error);
    answers('Rome is old [1].');
    await ask('How old is Rome?');
    await settled();
    expect(last()).toMatchObject({ content: expect.stringMatching(/^Rome is old \[\d\]\.$/), check: { state, sentences: [{ verdict: 'pending' }] } });
  });

  it('checks nothing when turned off, or without sources', async () => {
    api.getSetting.mockResolvedValue('off');
    answers('Rome is old [1].');
    await ask('How old is Rome?');
    expect(last().check?.state).toBe('off');
    api.getSetting.mockResolvedValue(null);
    api.searchCorpus.mockResolvedValue([]);
    answers('From general knowledge.');
    await ask('What is Zorb?');
    expect(last().check).toBeUndefined();
    expect(api.checkSentence).not.toHaveBeenCalled();
  });

  it('ends quietly when the question is asked again, and never saves a pass as running', async () => {
    let release!: (v: boolean) => void;
    api.checkSentence.mockImplementationOnce(() => new Promise((r) => { release = r; })).mockResolvedValue(true);
    answers('Rome is old [1].');
    await ask('How old is Rome?');
    await vi.waitFor(() => expect(api.checkSentence).toHaveBeenCalledTimes(1));
    const saved = (api.saveThread.mock.calls as any[]).at(-1)[0].messages.at(-1);
    expect(saved.check).toMatchObject({ state: 'stopped', sentences: [{ verdict: 'pending' }] });
    answers('Rome is ancient [1].');
    await ask('How old is Rome?', true);
    release(false);
    await settled();
    expect(api.fixSentence).not.toHaveBeenCalled();
    expect(last().content).toMatch(/^Rome is ancient/);
    expect(last().check?.state).toBe('done');
  });
});
