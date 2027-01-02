import { useSyncExternalStore } from 'react';
import { AnswerCheck, ChatAttachment, ChatMessage, ChatSummary, ChatThread, CheckedSentence, CitationEvidence, ContextUse } from '../types';
import { api } from '../services/tauri';
import { registerPassages, remapCitations, splitThinking, stripCitations, titleFromQuestion } from './citations';
import { noteTitle, parseNoteRequest } from './noteRequest';
import { applyFix, claimText, locate, planCheck } from './answerCheck';

/**
 * Every chat session, across notebooks. Lives outside React, so an answer keeps being written (and
 * saved) whichever chat or notebook is on screen, and streaming re-renders only the chat panel.
 */

type Registry = Record<number, CitationEvidence>;

interface ChatState {
  /** Chats whose messages are loaded. */
  threads: Record<string, ChatThread>;
  /** Every chat in every notebook, newest first. */
  summaries: ChatSummary[];
  /** Chats with an answer in progress. */
  running: Record<string, true>;
  /** Chats that finished an answer while another was on screen. */
  unread: Record<string, true>;
  /** Unsent text and attachments, per chat (see `draftKey`). */
  drafts: Record<string, string>;
  attachments: Record<string, ChatAttachment[]>;
  /** Numbered citations, per notebook. */
  evidence: Record<string, Registry>;
  /** The chat on screen, or null for a new one. */
  activeId: string | null;
}

export interface SendOptions {
  notebookId: string;
  query: string;
  grounded: boolean;
  think: boolean;
  pinTitles: string[];
  onlyMySources: boolean;
  regenerate?: boolean;
}

/** Saves a note in a notebook: over `replaces` if the user hasn't touched that one, else as a new
 *  note. Throws if it couldn't be saved. */
export type NoteSaver = (notebookId: string, title: string, markdown: string, replaces?: { id: string; savedAt: string }) => Promise<{ id: string; title: string; savedAt: string }>;

interface Run { requestId: string; cancelled: boolean }

export const CHECK_SETTING = 'check_answers';
/** How long a correction takes on screen. Matches `check-old` in index.css. */
const SWAP_MS = 1800;
const DRAFTS_KEY = 'alexandria_drafts';
const SAVE_WHILE_STREAMING_MS = 1500;
/** More than any model's prompt has room for, so the backend does (and reports) the real cut. */
const ATTACHMENT_CHARS = 120_000;
const NO_EVIDENCE: Registry = {};
const NO_ATTACHMENTS: ChatAttachment[] = [];

export const uid = (p: string) => `${p}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const nowTime = () => new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

function readDrafts(): Record<string, string> {
  try { return JSON.parse(localStorage.getItem(DRAFTS_KEY) || '{}'); } catch { return {}; }
}

function without<T>(rec: Record<string, T>, key: string): Record<string, T> {
  if (!(key in rec)) return rec;
  const next = { ...rec };
  delete next[key];
  return next;
}

/** Follow-ups like "what about its causes?" retrieve badly on their own. */
function retrievalQuery(query: string, history: ChatMessage[]): string {
  const prevUser = [...history].reverse().find((m) => m.role === 'user')?.content;
  if (!prevUser) return query;
  const tokens = query.trim().split(/\s+/);
  // A follow-up that names its own subject ("Next stop is the Colosseum. What happened there?")
  // stands alone: prepending the previous question would drown that subject out of the search.
  const namesSubject = tokens.slice(1).some((w) => /^[A-Z][a-z]/.test(w.replace(/^[^A-Za-z]+/, '')));
  if (namesSubject) return query;
  const anaphoric = /\b(it|its|they|them|their|this|that|these|those|he|she|his|her|there|then)\b/i.test(query);
  return tokens.length <= 8 || anaphoric ? `${prevUser} ${query}` : query;
}

/** What the last question in `messages` is about, past any "a note on this". */
function noteSubject(messages: ChatMessage[]): string {
  for (const m of [...messages].reverse()) {
    if (m.role !== 'user') continue;
    const asked = parseNoteRequest(m.content);
    if (!asked) return m.content;
    if (asked.title) return asked.topic;
    if (m.attached?.length) return m.attached[0].title;
  }
  return '';
}

class ChatStore {
  private state: ChatState = {
    threads: {}, summaries: [], running: {}, unread: {}, drafts: readDrafts(), attachments: {}, evidence: {}, activeId: null,
  };
  private listeners = new Set<() => void>();
  private runs = new Map<string, Run>();
  /** Last save per chat; the next waits for it, so an older version never lands on a newer one. */
  private saves = new Map<string, Promise<unknown>>();
  private deleted = new Set<string>();
  private evidenceTimers = new Map<string, number>();
  private draftTimer = 0;

  get = () => this.state;
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  private set(patch: Partial<ChatState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((fn) => fn());
  }

  // ------------------------------------------------------------------ loading and navigation
  async refreshSummaries() {
    const saved = await api.listAllChats();
    const known = new Set(saved.map((s) => s.id));
    const unsaved = this.state.summaries.filter((s) => this.runs.has(s.id) && !known.has(s.id));
    this.set({ summaries: [...unsaved, ...saved].filter((s) => !this.deleted.has(s.id)) });
  }

  /** Load a notebook's chats and citations. Chats already in memory are newer than disk: kept. */
  async loadNotebook(notebookId: string) {
    const [threads, rawEvidence] = await Promise.all([api.listThreads(notebookId), api.loadEvidence(notebookId)]);
    const merged = { ...this.state.threads };
    for (const t of threads) if (!merged[t.id] && !this.deleted.has(t.id)) merged[t.id] = t;
    let registry = this.state.evidence[notebookId];
    if (!registry) {
      try { registry = rawEvidence ? JSON.parse(rawEvidence) : {}; } catch { registry = {}; }
      registry = { ...registry };
      // Older threads carried their sources inline; fold them in so their citations resolve.
      for (const t of threads) for (const m of t.messages) for (const s of m.sources ?? []) {
        if (!registry[s.index]) registry[s.index] = s;
      }
    }
    this.set({ threads: merged, evidence: { ...this.state.evidence, [notebookId]: registry } });
  }

  open(id: string | null) {
    this.set({ activeId: id, unread: id ? without(this.state.unread, id) : this.state.unread });
  }

  /** The chat to show when a notebook opens: `preferred` if it still exists, else the newest. */
  latestIn(notebookId: string, preferred?: string | null): string | null {
    const mine = Object.values(this.state.threads).filter((t) => t.notebookId === notebookId);
    if (preferred && mine.some((t) => t.id === preferred)) return preferred;
    return mine.sort((a, b) => b.updatedAt - a.updatedAt)[0]?.id ?? null;
  }

  // ------------------------------------------------------------------ drafts
  setDraft(key: string, text: string) {
    this.set({ drafts: text ? { ...this.state.drafts, [key]: text } : without(this.state.drafts, key) });
    window.clearTimeout(this.draftTimer);
    this.draftTimer = window.setTimeout(() => localStorage.setItem(DRAFTS_KEY, JSON.stringify(this.state.drafts)), 300);
  }

  setAttachments(key: string, fn: (prev: ChatAttachment[]) => ChatAttachment[]) {
    this.set({ attachments: { ...this.state.attachments, [key]: fn(this.state.attachments[key] ?? NO_ATTACHMENTS) } });
  }

  /** A deleted note can't stay attached to an unsent question. */
  dropAttachment(id: string) {
    const next = Object.fromEntries(Object.entries(this.state.attachments).map(([k, v]) => [k, v.filter((a) => a.id !== id)]));
    this.set({ attachments: next });
  }

  // ------------------------------------------------------------------ citations
  /** Number passages for a notebook, reusing the numbers of ones it already cites. */
  register(notebookId: string, passages: CitationEvidence[]): CitationEvidence[] {
    const registry = this.state.evidence[notebookId] ?? NO_EVIDENCE;
    const { numbered, added } = registerPassages(registry, passages);
    if (added.length) {
      const next = { ...registry };
      for (const r of added) next[r.index] = r;
      this.set({ evidence: { ...this.state.evidence, [notebookId]: next } });
      window.clearTimeout(this.evidenceTimers.get(notebookId));
      this.evidenceTimers.set(notebookId, window.setTimeout(() => {
        const current = this.state.evidence[notebookId];
        if (current) api.setSetting(`evidence:${notebookId}`, JSON.stringify(current));
      }, 200));
    }
    return numbered;
  }

  // ------------------------------------------------------------------ editing chats
  private patchThread(id: string, fn: (t: ChatThread) => ChatThread) {
    const t = this.state.threads[id];
    if (t) this.set({ threads: { ...this.state.threads, [id]: fn(t) } });
  }

  private patchMessage(threadId: string, messageId: string, patch: Partial<ChatMessage>) {
    this.patchThread(threadId, (t) => ({ ...t, messages: t.messages.map((m) => (m.id === messageId ? { ...m, ...patch } : m)) }));
  }

  private touchSummary(t: ChatThread) {
    const entry: ChatSummary = { id: t.id, notebookId: t.notebookId, title: t.title, updatedAt: t.updatedAt };
    this.set({ summaries: [entry, ...this.state.summaries.filter((s) => s.id !== t.id)].sort((a, b) => b.updatedAt - a.updatedAt) });
  }

  private save(id: string): Promise<unknown> {
    const next = (this.saves.get(id) ?? Promise.resolve()).then(() => {
      const t = this.state.threads[id];
      if (!t || this.deleted.has(id)) return;
      // An answer still being written is stored as interrupted: that's what it is if the app
      // closes now. The final save replaces it.
      // Likewise, a check still going is stored as stopped.
      const messages = t.messages.map((m) => {
        const kept = m.check?.state === 'running' ? { ...m, check: { ...m.check, state: 'stopped' as const, swapping: undefined, sentences: m.check.sentences.map(unread) } } : m;
        return kept.isStreaming ? { ...kept, isStreaming: false, status: undefined, interrupted: true } : kept;
      });
      return api.saveThread({ ...t, messages });
    });
    this.saves.set(id, next);
    return next;
  }

  async rename(id: string, title: string) {
    const clean = title.trim();
    if (!clean) return;
    if (!this.state.threads[id]) {
      const nb = this.state.summaries.find((s) => s.id === id)?.notebookId;
      if (nb) await this.loadNotebook(nb);
    }
    this.patchThread(id, (t) => ({ ...t, title: clean }));
    this.set({ summaries: this.state.summaries.map((s) => (s.id === id ? { ...s, title: clean } : s)) });
    await this.save(id);
  }

  async remove(id: string) {
    const t = this.state.threads[id];
    this.stop(id);
    t?.messages.forEach((m) => this.stopCheck(m.id));
    this.deleted.add(id);
    this.setDraft(id, '');
    this.set({ threads: without(this.state.threads, id), summaries: this.state.summaries.filter((s) => s.id !== id), unread: without(this.state.unread, id) });
    if (this.state.activeId === id) this.open(t ? this.latestIn(t.notebookId) : null);
    await this.saves.get(id);
    await api.deleteThread(id);
  }

  /** Stop and forget a notebook's chats, before the notebook itself is deleted. */
  async forgetNotebook(notebookId: string) {
    const ids = this.state.summaries.filter((s) => s.notebookId === notebookId).map((s) => s.id);
    for (const id of ids) { this.stop(id); this.state.threads[id]?.messages.forEach((m) => this.stopCheck(m.id)); this.deleted.add(id); }
    const threads = Object.fromEntries(Object.entries(this.state.threads).filter(([, t]) => t.notebookId !== notebookId));
    window.clearTimeout(this.evidenceTimers.get(notebookId));
    this.set({ threads, summaries: this.state.summaries.filter((s) => s.notebookId !== notebookId), evidence: without(this.state.evidence, notebookId) });
    await Promise.all(ids.map((id) => this.saves.get(id)));
  }

  // ------------------------------------------------------------------ asking
  stop(id: string) {
    const run = this.runs.get(id);
    if (!run) return;
    this.stopCheck(run.requestId);
    run.cancelled = true;
    api.cancelGeneration(run.requestId);
  }

  // ------------------------------------------------------------------ checking answers
  /** Passes under way, by answer. */
  private checks = new Map<string, { cancelled: boolean }>();

  /** End the pass over an answer. What it already found stays. */
  stopCheck(messageId: string) {
    const pass = this.checks.get(messageId);
    if (!pass) return;
    pass.cancelled = true;
    api.cancelGeneration(checkId(messageId));
  }

  private message(threadId: string, messageId: string) {
    return this.deleted.has(threadId) ? undefined : this.state.threads[threadId]?.messages.find((m) => m.id === messageId);
  }

  private patchCheck(threadId: string, messageId: string, patch: Partial<AnswerCheck>) {
    const check = this.message(threadId, messageId)?.check;
    if (check) this.patchMessage(threadId, messageId, { check: { ...check, ...patch } });
  }

  /** Change what is known about sentence `i`, and its text in the answer if that changes too. */
  private patchSentence(threadId: string, messageId: string, i: number, patch: Partial<AnswerCheck['sentences'][number]>, more: Partial<AnswerCheck> = {}) {
    const m = this.message(threadId, messageId);
    if (!m?.check) return;
    const old = m.check.sentences[i];
    let content = m.content;
    if (patch.text !== undefined) {
      const at = locate(content, m.check)[i];
      if (at < 0) return;
      content = content.slice(0, at) + patch.text + content.slice(at + old.text.length);
    }
    const sentences = m.check.sentences.map((s, j) => (j === i ? { ...s, ...patch } : s));
    this.patchMessage(threadId, messageId, { content, check: { ...m.check, sentences, ...more } });
  }

  /** Read a finished answer back against its sources, correcting what they don't say. */
  private async checkAnswer(threadId: string, messageId: string, off: boolean) {
    const m = this.message(threadId, messageId);
    const sources = m?.sources ?? [];
    if (!m || !sources.length) return;
    const { cited, uncited } = planCheck(splitThinking(m.content).answer, sources.map((s) => s.index));
    const pass = { cancelled: false };
    this.checks.set(messageId, pass);
    this.patchMessage(threadId, messageId, {
      check: { state: off ? 'off' : cited.length ? 'running' : 'done', uncited, sentences: cited.map((s) => ({ text: s.raw, verdict: 'pending' as const })) },
    });
    let state: AnswerCheck['state'] = off ? 'off' : 'done';
    try {
      for (let i = 0; !off && i < cited.length; i++) {
        // Gone when the chat was deleted or the question asked again.
        if (pass.cancelled || !this.message(threadId, messageId)) { state = 'stopped'; break; }
        const passages = cited[i].cites.map((n) => sources.find((s) => s.index === n)!);
        const claim = claimText(cited[i].raw);
        this.patchSentence(threadId, messageId, i, { verdict: 'checking' });
        if (await api.checkSentence(checkId(messageId), claim, passages)) {
          this.patchSentence(threadId, messageId, i, { verdict: 'ok' });
          continue;
        }
        this.patchSentence(threadId, messageId, i, { verdict: 'fixing' });
        // Flagged but not corrected, should the next step fail or be stopped.
        const fixed = pass.cancelled ? null : await api.fixSentence(checkId(messageId), claim, passages).catch((e) => {
          this.patchSentence(threadId, messageId, i, { verdict: 'uncertain' });
          throw e;
        });
        if (!fixed) { this.patchSentence(threadId, messageId, i, { verdict: 'uncertain' }); continue; }
        this.patchSentence(threadId, messageId, i, { verdict: 'fixed', text: applyFix(cited[i].raw, fixed), original: cited[i].raw }, { swapping: i });
        window.setTimeout(() => {
          if (this.message(threadId, messageId)?.check?.swapping === i) this.patchCheck(threadId, messageId, { swapping: undefined });
        }, SWAP_MS);
      }
    } catch (e) {
      const why = String(e);
      state = pass.cancelled ? 'stopped' : why.includes('unsupported') ? 'unsupported' : 'failed';
      if (state === 'failed') console.warn('Could not check the answer', e);
    }
    this.checks.delete(messageId);
    const left = this.message(threadId, messageId)?.check;
    if (!left) return;
    this.patchCheck(threadId, messageId, { state, sentences: left.sentences.map(unread) });
    await this.save(threadId);
  }

  /** Put a corrected sentence back as the model wrote it. */
  async undoFix(threadId: string, messageId: string, i: number) {
    const s = this.message(threadId, messageId)?.check?.sentences[i];
    if (!s?.original) return;
    this.patchSentence(threadId, messageId, i, { text: s.original, verdict: 'uncertain', original: undefined });
    await this.save(threadId);
  }

  // ------------------------------------------------------------------ notes from answers
  /** Set by the app, which owns the notes. */
  saveNote: NoteSaver | null = null;

  /** Answers being saved as notes, so a double click doesn't make two. */
  private savingNotes = new Set<string>();

  /** Turn an answer into a note, titled after the question it answers. */
  async makeNote(threadId: string, messageId: string, requested = false, replaces?: { id: string; savedAt: string }) {
    const thread = this.state.threads[threadId];
    const at = thread?.messages.findIndex((m) => m.id === messageId) ?? -1;
    if (!thread || at < 0 || !this.saveNote || this.savingNotes.has(messageId)) return;
    const message = thread.messages[at];
    const title = noteTitle(noteSubject(thread.messages.slice(0, at)));
    const text = stripCitations(splitThinking(message.content).answer, (message.sources ?? []).map((s) => s.index));
    this.savingNotes.add(messageId);
    try {
      const note = await this.saveNote(thread.notebookId, title, text, replaces);
      this.patchMessage(threadId, messageId, { note: { ...note, requested } });
    } finally {
      this.savingNotes.delete(messageId);
    }
    await this.save(threadId);
  }

  /** The note made from an answer is gone; the answer shows in the chat again. */
  forgetNote(noteId: string) {
    return this.patchNote(noteId, () => undefined);
  }

  renameNote(noteId: string, title: string) {
    return this.patchNote(noteId, (note) => ({ ...note, title }));
  }

  private async patchNote(noteId: string, fn: (note: NonNullable<ChatMessage['note']>) => ChatMessage['note']) {
    for (const t of Object.values(this.state.threads)) {
      const m = t.messages.find((x) => x.note?.id === noteId);
      if (!m?.note) continue;
      this.patchMessage(t.id, m.id, { note: fn(m.note) });
      await this.save(t.id);
    }
  }

  /** Ask in the chat on screen (creating it if needed). Other chats' answers carry on. */
  async send(opts: SendOptions) {
    const query = opts.query.trim();
    const activeId = this.state.activeId;
    if (!query || (activeId && this.runs.has(activeId))) return;
    const { notebookId, grounded } = opts;
    const key = draftKey(activeId, notebookId);
    const draft = this.state.attachments[key] ?? NO_ATTACHMENTS;
    const existing = activeId ? this.state.threads[activeId] : undefined;
    const thread: ChatThread = existing
      ?? { id: uid('thread'), notebookId, title: titleFromQuestion(query), messages: [], createdAt: Date.now(), updatedAt: Date.now() };
    const id = thread.id;

    let base = thread.messages;
    let oldNote: ChatMessage['note'];
    if (opts.regenerate) {
      // Drop the last answer; keep the question that produced it.
      const end = base.map((m) => m.role).lastIndexOf('user') + 1;
      oldNote = base.slice(end).find((m) => m.note?.requested)?.note;
      base.slice(end).forEach((m) => this.stopCheck(m.id));
      base = base.slice(0, end);
    } else {
      const attached = draft.map((a) => ({ ...a, content: a.content.slice(0, ATTACHMENT_CHARS) }));
      base = [...base, {
        id: uid('m'), role: 'user', content: query, timestamp: nowTime(),
        ...(attached.length ? { attachments: attached.map((a) => a.title), attached } : {}),
      }];
    }
    // From the question itself, so trying again sends what was attached to it.
    const attachments = base[base.length - 1]?.attached ?? NO_ATTACHMENTS;
    const earlier = base.slice(0, -1);
    const answerId = uid('m');
    const noteRequest = parseNoteRequest(query);
    const placeholder: ChatMessage = { id: answerId, role: 'assistant', content: '', timestamp: nowTime(), mode: grounded ? 'grounded' : 'direct', isStreaming: true, ...(noteRequest ? { asNote: true } : {}) };
    const run: Run = { requestId: answerId, cancelled: false };
    this.runs.set(id, run);
    const started = { ...thread, messages: [...base, placeholder], updatedAt: Date.now() };
    this.set({ threads: { ...this.state.threads, [id]: started }, running: { ...this.state.running, [id]: true }, activeId: id });
    this.touchSummary(started);
    if (!opts.regenerate) {
      this.setDraft(key, '');
      this.setAttachments(key, () => NO_ATTACHMENTS);
    }
    this.save(id); // the question is safe from here on

    let raw = '';
    let reasoning = '';
    let frame = 0;
    let citeMap: number[] = [];
    const checkSetting = grounded ? api.getSetting(CHECK_SETTING) : null;
    let error: string | undefined;
    let cutShort = false;
    let context: ContextUse | undefined;
    const saver = window.setInterval(() => { if (raw) this.save(id); }, SAVE_WHILE_STREAMING_MS);
    const flush = () => { frame = 0; this.patchMessage(id, answerId, { content: remapCitations(raw, citeMap), reasoning }); };
    // One render per frame. Frames stop while the window is hidden, so fall back to a timer there.
    const schedule = () => { if (!frame) frame = document.hidden ? window.setTimeout(flush, 200) : requestAnimationFrame(flush); };

    try {
      let passages: CitationEvidence[] | null = null;
      if (grounded) {
        const search = !noteRequest ? retrievalQuery(query, earlier)
          : !noteRequest.title ? noteSubject(base) || query
            : noteRequest.followsUp ? retrievalQuery(noteRequest.topic, earlier) : noteRequest.topic;
        passages = await api.searchCorpus(search, 6, opts.pinTitles, opts.onlyMySources, notebookId);
        const sources = this.register(notebookId, passages);
        citeMap = sources.map((s) => s.index);
        this.patchMessage(id, answerId, { sources, noMatches: sources.length === 0 });
      }
      if (!run.cancelled) {
        const result = await api.streamChat(
          {
            id: run.requestId,
            query,
            history: earlier.filter((m) => !m.error && m.content.trim()).map((m) => ({ role: m.role, content: m.role === 'assistant' ? stripCitations(m.content) : m.content })),
            passages,
            attachment: attachments.length
              ? {
                  title: attachments.length === 1 ? attachments[0].title : `${attachments.length} attachments`,
                  content: attachments.map((a) => (attachments.length === 1 ? a.content : `## ${a.title}\n\n${a.content}`)).join('\n\n---\n\n'),
                }
              : undefined,
            think: opts.think,
            asNote: !!noteRequest,
          },
          {
            onToken: (t) => { raw += t; schedule(); },
            onReasoning: (t) => { reasoning += t; schedule(); },
            onStatus: (status) => {
              if (run.cancelled) api.cancelGeneration(run.requestId); // Stop was pressed before the request arrived
              this.patchMessage(id, answerId, { status });
            },
            onModel: (model) => this.patchMessage(id, answerId, { model }),
            onContext: (use) => { context = use; this.patchMessage(id, answerId, { context }); },
            onUsage: (counted) => { if (context) this.patchMessage(id, answerId, { context: { ...context, counted } }); },
            onCutShort: () => { cutShort = true; },
            onRestart: () => { raw = ''; reasoning = ''; cutShort = false; schedule(); },
          }
        );
        error = result.error;
      }
    } catch (e) {
      error = `Something went wrong: ${e instanceof Error ? e.message : String(e)}`;
    }

    window.clearInterval(saver);
    if (frame) { cancelAnimationFrame(frame); window.clearTimeout(frame); }
    const content = remapCitations(raw, citeMap).trim();
    const checkOff = (await checkSetting) === 'off';
    this.patchMessage(id, answerId, {
      content,
      reasoning: reasoning.trim() || undefined,
      // Whatever was written is kept; the error then shows as an interruption.
      error: error && !content ? error : undefined,
      interrupted: cutShort || (!!error && !!content) || undefined,
      isStreaming: false,
      status: undefined,
    });
    this.patchThread(id, (t) => ({ ...t, updatedAt: Date.now() }));
    const whole = !!content && !error && !cutShort && !run.cancelled && !this.deleted.has(id);
    const checkable = whole && grounded;
    // A note holds the corrected text, so its chat waits for the pass. Stop ends just the pass.
    if (noteRequest && checkable) await this.checkAnswer(id, answerId, checkOff);
    // Only a whole answer becomes a note. One that was stopped or cut short stays in the chat.
    if (noteRequest && whole && !this.message(id, answerId)?.note && !this.deleted.has(id)) {
      try {
        await this.makeNote(id, answerId, true, oldNote);
      } catch (e) {
        console.error('Could not save the note', e); // the answer stays in the chat, with its New note button
      }
    }
    // No new note took its place, so the old one stays within reach.
    const finished = this.state.threads[id]?.messages.find((m) => m.id === answerId);
    if (oldNote && finished && !finished.note) this.patchMessage(id, answerId, { note: { ...oldNote, requested: false } });
    this.runs.delete(id);
    this.set({
      running: without(this.state.running, id),
      unread: this.state.activeId === id || this.deleted.has(id) ? this.state.unread : { ...this.state.unread, [id]: true },
    });
    const done = this.state.threads[id];
    if (done) this.touchSummary(done);
    if (!noteRequest && checkable) void this.checkAnswer(id, answerId, checkOff); // the chat is free meanwhile
    await this.save(id);
  }
}

/** A sentence whose check never finished. */
const unread = (s: CheckedSentence): CheckedSentence => (s.verdict === 'checking' || s.verdict === 'fixing' ? { ...s, verdict: 'pending' } : s);
const checkId = (messageId: string) => `${messageId}:check`;

/** Drafts belong to a chat; a new chat's belongs to its notebook until it's sent. */
export const draftKey = (threadId: string | null, notebookId: string) => threadId ?? `new:${notebookId}`;

export const chatStore = new ChatStore();

/** Subscribe to part of the store. `select` must return a stored value, not build a new one. */
export function useChats<T>(select: (s: ChatState) => T): T {
  return useSyncExternalStore(chatStore.subscribe, () => select(chatStore.get()));
}

export const selectEvidence = (notebookId: string) => (s: ChatState) => s.evidence[notebookId] ?? NO_EVIDENCE;
export const selectAttachments = (key: string) => (s: ChatState) => s.attachments[key] ?? NO_ATTACHMENTS;
