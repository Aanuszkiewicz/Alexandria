import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  BookOpen, ChevronDown, Code, Eye, FileText, Moon, PanelLeftClose, PanelLeftOpen,
  PencilLine, Settings2, Sun, X, Bookmark, BookmarkCheck, MessageSquarePlus, Check, Loader2, Circle, FileDown,
} from 'lucide-react';
import { Sidebar } from './components/sources/SourcesDrawer';
import { NotebookCanvas, ViewMode } from './components/editor/NotebookCanvas';
import { ResearchChat } from './components/chat/ResearchChat';
import { SourceNoteCanvas } from './components/evidence/SourceNoteCanvas';
import { NotebooksModal } from './components/notebooks/NotebooksModal';
import { ProfileModal } from './components/profile/ProfileModal';
import { SetupScreen, loadSetupState, needsSetup } from './components/setup/SetupScreen';
import { IconButton, Tip } from './components/common/Tooltip';
import {
  ChatAttachment, ChatMessage, ChatThread, CitationEvidence, EngineStatus, FullArticleRecord,
  HardwareProfile, NotebookSummary, PinnedSource, ProjectNote, SourceScope,
} from './types';
import { api } from './services/tauri';
import { useTheme } from './lib/theme';
import { DragPayload } from './lib/dnd';
import { registerPassages, remapCitations, titleFromQuestion } from './lib/citations';

const WELCOME_MARKDOWN = `# My first notebook

Ask a question in the chat on the right. Answers cite your library like this [1] — hover a number to see the passage.

- **Pin sources** on the left to focus the chat on them.
- **Drag** a note or source into the chat to use it as context.
- Select text here to **cite** or **verify** it.
`;

type DocRef = { kind: 'notebook' | 'note'; id: string };
type ActiveSource = { title: string; evidence?: CitationEvidence; article?: FullArticleRecord; mode: 'passage' | 'full' };
type SaveState = 'saved' | 'saving' | 'unsaved';

const LS = {
  lastNotebook: 'alexandria_last_notebook',
  grounded: 'alexandria_grounded',
  think: 'alexandria_think',
  chatCollapsed: 'alexandria_chat_collapsed',
  sidebarCollapsed: 'alexandria_sidebar_collapsed',
  viewMode: 'alexandria_view_mode',
  scope: (nb: string) => `alexandria_scope_${nb}`,
  thread: (nb: string) => `alexandria_thread_${nb}`,
  order: (kind: 'notes' | 'pins', nb: string) => `alexandria_order_${kind}_${nb}`,
};

const nowTime = () => new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const uid = (p: string) => `${p}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

function applyOrder<T extends { id: string }>(items: T[], key: string): T[] {
  try {
    const ids: string[] = JSON.parse(localStorage.getItem(key) || '[]');
    const pos = new Map(ids.map((id, i) => [id, i]));
    // Unknown (new) items first, then the saved order.
    return [...items].sort((a, b) => (pos.get(a.id) ?? -1) - (pos.get(b.id) ?? -1));
  } catch {
    return items;
  }
}

function saveOrder(items: { id: string }[], key: string) {
  localStorage.setItem(key, JSON.stringify(items.map((i) => i.id)));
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

export const App: React.FC = () => {
  const theme = useTheme();

  // ------------------------------------------------------------------ core state
  const [booting, setBooting] = useState(true);
  const [notebooks, setNotebooks] = useState<NotebookSummary[]>([]);
  const [notebookId, setNotebookId] = useState<string>('');
  const [notes, setNotes] = useState<ProjectNote[]>([]);
  const [pins, setPins] = useState<PinnedSource[]>([]);
  const [threads, setThreads] = useState<ChatThread[]>([]);
  const [threadId, setThreadId] = useState<string | null>(null);
  const [evidence, setEvidence] = useState<Record<number, CitationEvidence>>({});

  const [doc, setDoc] = useState<DocRef>({ kind: 'notebook', id: '' });
  const [docContent, setDocContent] = useState('');
  const [saveState, setSaveState] = useState<SaveState>('saved');
  const [viewMode, setViewMode] = useState<ViewMode>(() => (localStorage.getItem(LS.viewMode) as ViewMode) || 'edit');
  const [activeSource, setActiveSource] = useState<ActiveSource | null>(null);
  /** Note just created: open it with the cursor ready at the end. */
  const [freshDocId, setFreshDocId] = useState<string | null>(null);

  const [grounded, setGrounded] = useState(() => localStorage.getItem(LS.grounded) !== 'false');
  const [think, setThink] = useState(() => localStorage.getItem(LS.think) === 'true');
  const [scope, setScope] = useState<SourceScope>('all');
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [isGenerating, setIsGenerating] = useState(false);

  const [chatCollapsed, setChatCollapsed] = useState(() => localStorage.getItem(LS.chatCollapsed) === 'true');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => localStorage.getItem(LS.sidebarCollapsed) === 'true');
  const [notebooksOpen, setNotebooksOpen] = useState(false);
  const [modelsOpen, setModelsOpen] = useState(false);
  const [setupOpen, setSetupOpen] = useState(false);

  const [profile, setProfile] = useState<HardwareProfile | null>(null);
  const [engine, setEngine] = useState<EngineStatus>({ state: 'idle' });
  const [corpusPassages, setCorpusPassages] = useState(0);
  const [toast, setToast] = useState<string | null>(null);

  // Refs mirror state for async callbacks that must not see stale values.
  const docRef = useRef(doc);
  const evidenceRef = useRef(evidence);
  const threadsRef = useRef(threads);
  const pendingSave = useRef<{ doc: DocRef; content: string } | null>(null);
  const saveTimer = useRef<number | null>(null);
  const toastTimer = useRef<number | null>(null);
  useEffect(() => { docRef.current = doc; }, [doc]);
  useEffect(() => { evidenceRef.current = evidence; }, [evidence]);
  useEffect(() => { threadsRef.current = threads; }, [threads]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 3200);
  }, []);

  // Persist small UI preferences
  useEffect(() => { localStorage.setItem(LS.grounded, String(grounded)); }, [grounded]);
  useEffect(() => { localStorage.setItem(LS.think, String(think)); }, [think]);
  useEffect(() => { localStorage.setItem(LS.chatCollapsed, String(chatCollapsed)); }, [chatCollapsed]);
  useEffect(() => { localStorage.setItem(LS.sidebarCollapsed, String(sidebarCollapsed)); }, [sidebarCollapsed]);
  useEffect(() => { localStorage.setItem(LS.viewMode, viewMode); }, [viewMode]);
  useEffect(() => { if (notebookId) localStorage.setItem(LS.scope(notebookId), scope); }, [scope, notebookId]);
  useEffect(() => { if (notebookId && threadId) localStorage.setItem(LS.thread(notebookId), threadId); }, [threadId, notebookId]);

  // ------------------------------------------------------------------ saving
  const notebooksRef = useRef(notebooks);
  const notesRef = useRef(notes);
  useEffect(() => { notebooksRef.current = notebooks; }, [notebooks]);
  useEffect(() => { notesRef.current = notes; }, [notes]);

  /** Write the pending edit to whichever document it belongs to. */
  const flushSave = useCallback(async () => {
    if (saveTimer.current) {
      window.clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    const pending = pendingSave.current;
    if (!pending) return;
    pendingSave.current = null;
    setSaveState('saving');
    const ts = Date.now();
    if (pending.doc.kind === 'notebook') {
      const nb = notebooksRef.current.find((n) => n.id === pending.doc.id);
      if (nb) {
        await api.saveNotebook({ id: nb.id, title: nb.title, content: pending.content, created_at: nb.createdAt, updated_at: ts });
        setNotebooks((prev) => prev.map((n) => (n.id === nb.id ? { ...n, content: pending.content, updatedAt: ts } : n)));
      }
    } else {
      const note = notesRef.current.find((n) => n.id === pending.doc.id);
      if (note) {
        const updated = { ...note, content: pending.content, updatedAt: new Date(ts).toISOString() };
        await api.saveNote(updated);
        setNotes((prev) => prev.map((n) => (n.id === note.id ? updated : n)));
      }
    }
    setSaveState(pendingSave.current ? 'unsaved' : 'saved');
  }, []);

  const handleEditorChange = useCallback((content: string) => {
    setDocContent(content);
    pendingSave.current = { doc: docRef.current, content };
    setSaveState('unsaved');
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => { flushSave(); }, 700);
  }, [flushSave]);

  // Flush on window close / reload
  useEffect(() => {
    const onUnload = () => { flushSave(); };
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, [flushSave]);

  // Evidence registry is per notebook and persisted, so citations in notes survive restarts.
  const evidenceSaveTimer = useRef<number | null>(null);
  useEffect(() => {
    if (!notebookId || booting) return;
    if (evidenceSaveTimer.current) window.clearTimeout(evidenceSaveTimer.current);
    evidenceSaveTimer.current = window.setTimeout(() => {
      api.setSetting(`evidence:${notebookId}`, JSON.stringify(evidence));
    }, 500);
  }, [evidence, notebookId, booting]);

  // ------------------------------------------------------------------ loading a notebook
  const loadNotebook = useCallback(async (id: string, list: NotebookSummary[]) => {
    const nb = list.find((n) => n.id === id) ?? list[0];
    if (!nb) return;
    const [record, nbNotes, nbPins, nbThreads, evRaw] = await Promise.all([
      api.loadNotebook(nb.id),
      api.listNotes(nb.id),
      api.listPins(nb.id),
      api.listThreads(nb.id),
      api.getSetting(`evidence:${nb.id}`),
    ]);

    let registry: Record<number, CitationEvidence> = {};
    try { registry = evRaw ? JSON.parse(evRaw) : {}; } catch { registry = {}; }
    // Older threads carried their sources inline; fold them in so their citations resolve.
    for (const t of nbThreads) for (const m of t.messages) for (const s of m.sources ?? []) {
      if (!registry[s.index]) registry[s.index] = s;
    }

    const savedThread = localStorage.getItem(LS.thread(nb.id));
    setNotebookId(nb.id);
    localStorage.setItem(LS.lastNotebook, nb.id);
    setNotes(applyOrder(nbNotes, LS.order('notes', nb.id)));
    setPins(applyOrder(nbPins, LS.order('pins', nb.id)));
    setThreads(nbThreads);
    setThreadId(nbThreads.find((t) => t.id === savedThread)?.id ?? nbThreads[0]?.id ?? null);
    setEvidence(registry);
    setScope((localStorage.getItem(LS.scope(nb.id)) as SourceScope) || 'all');
    setAttachments([]);
    setActiveSource(null);
    setDoc({ kind: 'notebook', id: nb.id });
    setDocContent(record?.content ?? nb.content ?? '');
    setSaveState('saved');
  }, []);

  // ------------------------------------------------------------------ boot
  useEffect(() => {
    (async () => {
      const [prof, stats] = await Promise.all([api.getHardwareProfile(), api.getCorpusStats()]);
      setProfile(prof);
      setCorpusPassages(stats.passages);
      // First run (or something was removed): offer the one-time downloads. "Not now" lasts
      // for this session only.
      loadSetupState().then((st) => {
        if (needsSetup(st) && !sessionStorage.getItem('setupDismissed')) setSetupOpen(true);
      });

      let list = await api.listNotebooks();
      if (list.length === 0) {
        const ts = Date.now();
        const first = { id: 'default_notebook', title: 'My first notebook', content: WELCOME_MARKDOWN, created_at: ts, updated_at: ts };
        await api.saveNotebook(first);
        list = [{ id: first.id, title: first.title, content: first.content, createdAt: ts, updatedAt: ts }];
      }
      setNotebooks(list);
      await loadNotebook(localStorage.getItem(LS.lastNotebook) || list[0].id, list);
      setBooting(false);
    })();
  }, [loadNotebook]);

  // Engine status: poll quickly while loading, slowly otherwise.
  useEffect(() => {
    let cancelled = false;
    let timer: number;
    const tick = async () => {
      const st = await api.getEngineStatus();
      if (cancelled) return;
      setEngine(st);
      timer = window.setTimeout(tick, st.state === 'loading' || st.state === 'idle' ? 1500 : 8000);
    };
    tick();
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, []);

  // ------------------------------------------------------------------ notebooks
  const switchNotebook = async (id: string) => {
    if (id === notebookId) return;
    if (isGenerating) await api.cancelGeneration();
    await flushSave();
    await loadNotebook(id, notebooksRef.current);
  };

  const createNotebook = async (title: string) => {
    await flushSave();
    const ts = Date.now();
    const id = uid('nb');
    const record = { id, title, content: `# ${title}\n\n`, created_at: ts, updated_at: ts };
    await api.saveNotebook(record);
    const next = [{ id, title, content: record.content, createdAt: ts, updatedAt: ts }, ...notebooksRef.current];
    setNotebooks(next);
    await loadNotebook(id, next);
  };

  const renameNotebook = async (id: string, title: string) => {
    const nb = notebooksRef.current.find((n) => n.id === id);
    if (!nb || !title.trim()) return;
    if (id === notebookId) await flushSave();
    const content = id === notebookId && doc.kind === 'notebook' ? docContent : nb.content;
    await api.saveNotebook({ id, title: title.trim(), content, created_at: nb.createdAt, updated_at: Date.now() });
    setNotebooks((prev) => prev.map((n) => (n.id === id ? { ...n, title: title.trim() } : n)));
  };

  const deleteNotebook = async (id: string) => {
    if (id === notebookId) return; // the modal never offers this
    await api.deleteNotebook(id);
    localStorage.removeItem(LS.order('notes', id));
    localStorage.removeItem(LS.order('pins', id));
    setNotebooks((prev) => prev.filter((n) => n.id !== id));
  };

  // ------------------------------------------------------------------ documents (notebook page + notes)
  const openDoc = async (next: DocRef) => {
    setActiveSource(null);
    if (next.kind === doc.kind && next.id === doc.id) return;
    await flushSave();
    let content = '';
    if (next.kind === 'notebook') {
      content = (await api.loadNotebook(next.id))?.content ?? '';
    } else {
      const local = notesRef.current.find((n) => n.id === next.id);
      content = local?.content ?? (await api.getNote(next.id))?.content ?? '';
    }
    setDoc(next);
    setDocContent(content);
    setSaveState('saved');
  };

  const createNote = async (opts?: { folder?: string; title?: string; content?: string; open?: boolean }) => {
    await flushSave();
    const title = (opts?.title || 'Untitled note').trim();
    const note: ProjectNote = {
      id: uid('note'),
      title,
      filename: `${title}.md`,
      content: opts?.content ?? `# ${title}\n\n`,
      updatedAt: new Date().toISOString(),
      folder: opts?.folder,
      notebookId,
    };
    await api.saveNote(note);
    setNotes((prev) => {
      const next = [note, ...prev];
      saveOrder(next, LS.order('notes', notebookId));
      return next;
    });
    if (opts?.open !== false) {
      setActiveSource(null);
      setFreshDocId(note.id);
      setViewMode('edit');
      setDoc({ kind: 'note', id: note.id });
      setDocContent(note.content || '');
      setSaveState('saved');
    }
    return note;
  };

  const renameNote = async (id: string, title: string) => {
    const note = notesRef.current.find((n) => n.id === id);
    const clean = title.trim();
    if (!note || !clean || clean === note.title) return;
    const isOpen = doc.kind === 'note' && doc.id === id;
    if (isOpen) await flushSave();
    // Keep a leading "# Old title" heading in sync with the name.
    const body = (isOpen ? docContent : note.content) ?? '';
    const heading = `# ${note.title}`;
    const content = body.startsWith(heading) && /^\s*($|\n)/.test(body.slice(heading.length)) ? `# ${clean}${body.slice(heading.length)}` : body;
    const updated = { ...note, title: clean, filename: `${clean}.md`, content };
    await api.saveNote(updated);
    setNotes((prev) => prev.map((n) => (n.id === id ? updated : n)));
    if (isOpen && content !== body) setDocContent(content);
  };

  const moveNote = async (id: string, folder: string | undefined) => {
    const note = notesRef.current.find((n) => n.id === id);
    if (!note) return;
    const updated = { ...note, folder, content: doc.id === id ? docContent : note.content };
    await api.saveNote(updated);
    setNotes((prev) => prev.map((n) => (n.id === id ? updated : n)));
  };

  const deleteNote = async (id: string) => {
    // Drop any unsaved edit for this note so it isn't written back after deletion.
    if (pendingSave.current?.doc.kind === 'note' && pendingSave.current.doc.id === id) {
      pendingSave.current = null;
      if (saveTimer.current) window.clearTimeout(saveTimer.current);
    }
    await api.deleteNote(id);
    setNotes((prev) => prev.filter((n) => n.id !== id));
    setAttachments((prev) => prev.filter((a) => a.id !== id));
    if (doc.kind === 'note' && doc.id === id) {
      const content = (await api.loadNotebook(notebookId))?.content ?? '';
      setDoc({ kind: 'notebook', id: notebookId });
      setDocContent(content);
      setSaveState('saved');
    }
  };

  const reorderNotes = (ids: string[]) => {
    setNotes((prev) => {
      const byId = new Map(prev.map((n) => [n.id, n]));
      const next = ids.map((id) => byId.get(id)!).filter(Boolean);
      saveOrder(next, LS.order('notes', notebookId));
      return next;
    });
  };

  const importFiles = async (files: File[]) => {
    const readable = files.filter((f) => /\.(md|markdown|txt)$/i.test(f.name) || f.type.startsWith('text/'));
    if (!readable.length) {
      showToast('Only .md and .txt files can be imported');
      return;
    }
    let last: ProjectNote | undefined;
    for (const f of readable) {
      const text = await f.text();
      const title = f.name.replace(/\.(md|markdown|txt)$/i, '');
      last = await createNote({ title, content: text, open: false });
    }
    if (last) await openDoc({ kind: 'note', id: last.id });
    showToast(readable.length === 1 ? `Imported ${readable[0].name}` : `Imported ${readable.length} files`);
  };

  // ------------------------------------------------------------------ pinned sources
  const pinArticle = async (rawTitle: string) => {
    const title = rawTitle.replace(/^\[\[|\]\]$/g, '').trim();
    if (!title) return;
    if (pins.some((p) => p.title.toLowerCase() === title.toLowerCase())) return;
    const pin = await api.addPin(notebookId, title);
    if (pin) {
      setPins((prev) => {
        const next = [...prev, pin];
        saveOrder(next, LS.order('pins', notebookId));
        return next;
      });
    }
  };

  const unpinArticle = async (id: string) => {
    await api.removePin(id);
    setPins((prev) => prev.filter((p) => p.id !== id));
  };

  const togglePin = (title: string) => {
    const existing = pins.find((p) => p.title.toLowerCase() === title.toLowerCase());
    if (existing) unpinArticle(existing.id);
    else pinArticle(title);
  };

  const reorderPins = (ids: string[]) => {
    setPins((prev) => {
      const byId = new Map(prev.map((p) => [p.id, p]));
      const next = ids.map((id) => byId.get(id)!).filter(Boolean);
      saveOrder(next, LS.order('pins', notebookId));
      return next;
    });
  };

  const openSource = useCallback(async (title: string, ev?: CitationEvidence) => {
    const article = await api.getFullArticle(title);
    setActiveSource({ title: article.title || title, evidence: ev, article, mode: ev ? 'passage' : 'full' });
  }, []);

  const openCitation = useCallback((ev: CitationEvidence) => openSource(ev.articleTitle, ev), [openSource]);
  const openWikiLink = useCallback((title: string) => openSource(title), [openSource]);

  // ------------------------------------------------------------------ attachments
  const attach = async (payload: DragPayload) => {
    setChatCollapsed(false);
    if (attachments.some((a) => a.id === payload.id)) return;
    let content = '';
    let title = payload.title;
    if (payload.kind === 'note') {
      if (payload.id === doc.id) content = docContent;
      else if (payload.id === notebookId) content = (await api.loadNotebook(notebookId))?.content ?? '';
      else content = notesRef.current.find((n) => n.id === payload.id)?.content ?? (await api.getNote(payload.id))?.content ?? '';
    } else {
      const article = await api.getFullArticle(payload.title);
      if (!article.found) {
        showToast(`"${payload.title}" isn't in your library`);
        return;
      }
      title = article.title;
      content = article.fullText;
    }
    setAttachments((prev) => [...prev, { id: payload.id, kind: payload.kind, title, content }]);
  };

  // ------------------------------------------------------------------ chat
  const activeThread = threads.find((t) => t.id === threadId) ?? null;

  const updateThread = (id: string, fn: (t: ChatThread) => ChatThread) => {
    setThreads((prev) => prev.map((t) => (t.id === id ? fn(t) : t)));
  };

  const newThread = () => {
    setThreadId(null); // created lazily on first message
  };

  const deleteThread = async (id: string) => {
    await api.deleteThread(id);
    setThreads((prev) => prev.filter((t) => t.id !== id));
    if (threadId === id) setThreadId(threadsRef.current.find((t) => t.id !== id)?.id ?? null);
  };

  const send = async (query: string, opts?: { regenerate?: boolean }) => {
    if (isGenerating || !query.trim()) return;
    const pinTitles = pins.map((p) => p.title);

    // 1. Thread + user message
    let thread = activeThread;
    if (!thread) {
      thread = { id: uid('thread'), notebookId, title: titleFromQuestion(query), messages: [], createdAt: Date.now(), updatedAt: Date.now() };
      setThreads((prev) => [thread!, ...prev]);
      setThreadId(thread.id);
    }
    const threadIdLocal = thread.id;

    let baseMessages = thread.messages;
    if (opts?.regenerate) {
      // Drop the last answer; keep the question that produced it.
      const lastUser = baseMessages.map((m) => m.role).lastIndexOf('user');
      baseMessages = baseMessages.slice(0, lastUser + 1);
    } else {
      const userMsg: ChatMessage = {
        id: uid('m'),
        role: 'user',
        content: query.trim(),
        timestamp: nowTime(),
        attachments: attachments.length ? attachments.map((a) => a.title) : undefined,
      };
      baseMessages = [...baseMessages, userMsg];
    }
    const history = baseMessages
      .slice(0, -1)
      .filter((m) => !m.error && m.content.trim())
      .map((m) => ({ role: m.role, content: m.content }));

    const attachment = attachments.length
      ? {
          title: attachments.length === 1 ? attachments[0].title : `${attachments.length} attachments`,
          content: attachments.map((a) => (attachments.length === 1 ? a.content : `## ${a.title}\n\n${a.content}`)).join('\n\n---\n\n'),
        }
      : undefined;

    const assistantId = uid('m');
    const placeholder: ChatMessage = {
      id: assistantId,
      role: 'assistant',
      content: '',
      timestamp: nowTime(),
      mode: grounded ? 'grounded' : 'direct',
      isStreaming: true,
    };
    updateThread(threadIdLocal, (t) => ({ ...t, messages: [...baseMessages, placeholder], updatedAt: Date.now() }));
    setIsGenerating(true);

    // 2. Retrieve
    let passages: CitationEvidence[] | null = null;
    let registered: CitationEvidence[] = [];
    if (grounded) {
      passages = await api.searchCorpus(retrievalQuery(query, baseMessages.slice(0, -1)), 6, pinTitles, scope === 'pinned');
      const { numbered, added } = registerPassages(evidenceRef.current, passages);
      registered = numbered;
      if (added.length) {
        const next = { ...evidenceRef.current };
        added.forEach((r) => { next[r.index] = r; });
        evidenceRef.current = next;
        setEvidence(next);
      }
      updateThread(threadIdLocal, (t) => ({
        ...t,
        messages: t.messages.map((m) => (m.id === assistantId ? { ...m, sources: registered, noMatches: registered.length === 0 } : m)),
      }));
    }

    // 3. Stream (batched to one render per frame)
    let raw = '';
    let reasoning = '';
    let frame = 0;
    const citeMap = registered.map((r) => r.index);
    const flush = () => {
      frame = 0;
      const content = remapCitations(raw, citeMap);
      updateThread(threadIdLocal, (t) => ({
        ...t,
        messages: t.messages.map((m) => (m.id === assistantId ? { ...m, content, reasoning } : m)),
      }));
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(flush); };

    const result = await api.streamChat(
      { query: query.trim(), history, passages, attachment, think },
      {
        onToken: (t) => { raw += t; schedule(); },
        onReasoning: (t) => { reasoning += t; schedule(); },
      }
    );
    if (frame) cancelAnimationFrame(frame);

    const final: ChatMessage = {
      ...placeholder,
      content: remapCitations(result.answer || raw, citeMap).trim(),
      reasoning: (result.reasoning || reasoning).trim() || undefined,
      sources: grounded ? registered : undefined,
      noMatches: grounded && registered.length === 0,
      error: result.error && !(result.answer || raw).trim() ? result.error : undefined,
      isStreaming: false,
    };
    const finalMessages = [...baseMessages, final];
    const latest = threadsRef.current.find((t) => t.id === threadIdLocal) ?? thread;
    const saved: ChatThread = { ...latest, messages: finalMessages, updatedAt: Date.now() };
    setThreads((prev) => prev.map((t) => (t.id === threadIdLocal ? saved : t)));
    setIsGenerating(false);
    if (!opts?.regenerate) setAttachments([]);
    await api.saveThread(saved);
  };

  const stop = () => { api.cancelGeneration(); };

  const regenerate = () => {
    const lastUser = [...(activeThread?.messages ?? [])].reverse().find((m) => m.role === 'user');
    if (lastUser) send(lastUser.content, { regenerate: true });
  };

  const insertIntoDoc = (text: string) => {
    setActiveSource(null);
    const next = docContent.trim() ? `${docContent.trimEnd()}\n\n${text.trim()}\n` : `${text.trim()}\n`;
    handleEditorChange(next);
    flushSave();
    showToast('Added to note');
  };

  // ------------------------------------------------------------------ keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'j') { e.preventDefault(); setChatCollapsed((c) => !c); }
      if (mod && e.key === '\\') { e.preventDefault(); setSidebarCollapsed((c) => !c); }
      if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); flushSave(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [flushSave]);

  // ------------------------------------------------------------------ derived
  const notebook = notebooks.find((n) => n.id === notebookId);
  const docTitle = doc.kind === 'notebook' ? notebook?.title ?? 'Notebook' : notes.find((n) => n.id === doc.id)?.title ?? 'Note';

  // Save the open document as Markdown, listing the passages its [n] citations point to.
  const exportDoc = async () => {
    const cited = new Set([...docContent.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1])));
    const sources = Object.values(evidence)
      .filter((e) => cited.has(e.index))
      .map((e) => ({ index: e.index, articleTitle: e.articleTitle, sectionPath: e.sectionPath }));
    try {
      const path = await api.exportMarkdown(docTitle, docContent, sources);
      showToast(`Saved to ${path.replace(/^.*\/Downloads\//, 'Downloads/')}`);
    } catch (e) {
      showToast(String(e));
    }
  };
  const isPinned = (title: string) => pins.some((p) => p.title.toLowerCase() === title.toLowerCase());

  if (booting) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-studio-bg text-studio-muted">
        <Loader2 className="h-5 w-5 animate-spin" />
      </div>
    );
  }

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-studio-bg text-studio-text">
      {/* ------------------------------------------------------------ header */}
      <header className="flex h-11 shrink-0 items-center justify-between gap-3 border-b border-studio-border bg-studio-panel px-3">
        <div className="flex min-w-0 items-center gap-1">
          <IconButton
            label={sidebarCollapsed ? 'Show sidebar' : 'Hide sidebar'}
            kbd="⌘\"
            onClick={() => setSidebarCollapsed((c) => !c)}
          >
            {sidebarCollapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
          </IconButton>
          <Tip label="Switch notebook">
            <button
              onClick={() => setNotebooksOpen(true)}
              className="flex min-w-0 items-center gap-2 rounded-md px-2 py-1 hover:bg-studio-card"
            >
              <img src="/alexandria-icon.png" alt="" className="h-4 w-4 rounded" />
              <span className="truncate text-[13px] font-semibold text-studio-strong">{notebook?.title ?? 'Notebook'}</span>
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-studio-muted" />
            </button>
          </Tip>
        </div>

        <div className="flex items-center gap-1">
          <EnginePill engine={engine} onClick={() => setModelsOpen(true)} />
          <IconButton label={theme.isDark ? 'Light mode' : 'Dark mode'} onClick={theme.toggle}>
            {theme.isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </IconButton>
          <IconButton label="Models & system" onClick={() => setModelsOpen(true)}>
            <Settings2 className="h-4 w-4" />
          </IconButton>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        {!sidebarCollapsed && (
          <Sidebar
            notebookId={notebookId}
            notebookTitle={notebook?.title ?? 'Notebook'}
            notes={notes}
            activeDoc={activeSource ? null : doc}
            onOpenDoc={openDoc}
            onNewNote={(folder) => createNote({ folder })}
            onRenameNote={renameNote}
            onMoveNote={moveNote}
            onDeleteNote={deleteNote}
            onReorderNotes={reorderNotes}
            onImportFiles={importFiles}
            pins={pins}
            activeSourceTitle={activeSource?.title}
            onOpenArticle={(t) => openSource(t)}
            onPin={pinArticle}
            onUnpin={unpinArticle}
            onReorderPins={reorderPins}
            onAttach={attach}
            scope={scope}
            onScopeChange={setScope}
            corpusPassages={corpusPassages}
          />
        )}

        {/* ------------------------------------------------------------ center */}
        <main className="flex min-w-0 flex-1 flex-col bg-studio-bg">
          <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-studio-border bg-studio-panel/60 px-3">
            <div className="flex min-w-0 items-center gap-1">
              <button
                onClick={() => setActiveSource(null)}
                className={`flex min-w-0 items-center gap-1.5 rounded-md px-2.5 py-1 text-xs ${
                  !activeSource ? 'bg-studio-card font-medium text-studio-strong' : 'text-studio-muted hover:text-studio-text'
                }`}
              >
                <FileText className="h-3.5 w-3.5 shrink-0" />
                <span className="max-w-[220px] truncate">{docTitle}</span>
              </button>
              {activeSource && (
                <div className="flex min-w-0 items-center gap-1 rounded-md bg-studio-card py-1 pl-2.5 pr-1 text-xs font-medium text-studio-strong">
                  <BookOpen className="h-3.5 w-3.5 shrink-0 text-studio-accent-fg" />
                  <span className="max-w-[240px] truncate">{activeSource.title}</span>
                  <IconButton label="Close source" className="!h-5 !w-5" onClick={() => setActiveSource(null)}>
                    <X className="h-3 w-3" />
                  </IconButton>
                </div>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-1">
              {activeSource ? (
                <>
                  {activeSource.evidence && (
                    <Segmented
                      value={activeSource.mode}
                      onChange={(mode) => setActiveSource((s) => (s ? { ...s, mode } : s))}
                      options={[
                        { value: 'passage', label: 'Passage' },
                        { value: 'full', label: 'Article' },
                      ]}
                    />
                  )}
                  <IconButton
                    label="Use in chat"
                    onClick={() => attach({ kind: 'article', id: `article:${activeSource.title}`, title: activeSource.title })}
                  >
                    <MessageSquarePlus className="h-4 w-4" />
                  </IconButton>
                  <IconButton
                    label={isPinned(activeSource.title) ? 'Unpin source' : 'Pin source'}
                    active={isPinned(activeSource.title)}
                    onClick={() => togglePin(activeSource.title)}
                  >
                    {isPinned(activeSource.title) ? <BookmarkCheck className="h-4 w-4" /> : <Bookmark className="h-4 w-4" />}
                  </IconButton>
                </>
              ) : (
                <>
                  <SaveIndicator state={saveState} />
                  <IconButton label="Export as Markdown" onClick={exportDoc}>
                    <FileDown className="h-4 w-4" />
                  </IconButton>
                  <Segmented
                    value={viewMode}
                    onChange={setViewMode}
                    options={[
                      { value: 'edit', label: 'Edit', icon: <PencilLine className="h-3.5 w-3.5" /> },
                      { value: 'markdown', label: 'Markdown source', icon: <Code className="h-3.5 w-3.5" /> },
                      { value: 'preview', label: 'Reading view', icon: <Eye className="h-3.5 w-3.5" /> },
                    ]}
                    iconOnly
                  />
                </>
              )}
            </div>
          </div>

          {activeSource ? (
            <SourceNoteCanvas
              title={activeSource.title}
              evidence={activeSource.evidence}
              article={activeSource.article}
              mode={activeSource.mode}
              onModeChange={(mode) => setActiveSource((s) => (s ? { ...s, mode } : s))}
              onInsertQuote={(text) => insertIntoDoc(text)}
              onPin={() => pinArticle(activeSource.title)}
              isPinned={isPinned(activeSource.title)}
            />
          ) : (
            <NotebookCanvas
              key={`${doc.kind}:${doc.id}`}
              autoFocus={freshDocId === doc.id}
              content={docContent}
              onChange={handleEditorChange}
              viewMode={viewMode}
              onViewModeChange={setViewMode}
              evidenceRegistry={evidence}
              onCitationClick={openCitation}
              onWikiLinkClick={openWikiLink}
              onPinArticle={pinArticle}
              pinTitles={pins.map((p) => p.title)}
              onRegisterEvidence={(ev) => {
                const { numbered, added } = registerPassages(evidenceRef.current, [ev]);
                if (added.length) {
                  const next = { ...evidenceRef.current, [added[0].index]: added[0] };
                  evidenceRef.current = next;
                  setEvidence(next);
                }
                return numbered[0].index;
              }}
            />
          )}
        </main>

        <ResearchChat
          threads={threads}
          activeThreadId={threadId}
          onSelectThread={setThreadId}
          onNewThread={newThread}
          onDeleteThread={deleteThread}
          messages={activeThread?.messages ?? []}
          onSend={send}
          onStop={stop}
          onRegenerate={regenerate}
          onInsert={insertIntoDoc}
          onCitationClick={openCitation}
          evidenceRegistry={evidence}
          isGenerating={isGenerating}
          grounded={grounded}
          onGroundedChange={setGrounded}
          think={think}
          onThinkChange={setThink}
          engine={engine}
          onOpenModels={() => setModelsOpen(true)}
          scope={scope}
          pins={pins}
          attachments={attachments}
          onAttach={attach}
          onRemoveAttachment={(id) => setAttachments((prev) => prev.filter((a) => a.id !== id))}
          openDoc={{ id: doc.kind === 'notebook' ? notebookId : doc.id, title: docTitle }}
          collapsed={chatCollapsed}
          onCollapsedChange={setChatCollapsed}
        />
      </div>

      <NotebooksModal
        isOpen={notebooksOpen}
        onClose={() => setNotebooksOpen(false)}
        notebooks={notebooks}
        activeNotebookId={notebookId}
        onSelect={(id) => { setNotebooksOpen(false); switchNotebook(id); }}
        onCreate={async (title) => { setNotebooksOpen(false); await createNotebook(title); }}
        onRename={renameNotebook}
        onDelete={deleteNotebook}
      />

      {setupOpen && (
        <SetupScreen
          profile={profile}
          onClose={() => { sessionStorage.setItem('setupDismissed', '1'); setSetupOpen(false); }}
          onChooseModel={() => setModelsOpen(true)}
          onReady={async () => setCorpusPassages((await api.getCorpusStats()).passages)}
        />
      )}

      <ProfileModal
        isOpen={modelsOpen}
        onClose={() => setModelsOpen(false)}
        profile={profile}
        engine={engine}
        onEngineChange={setEngine}
        corpusPassages={corpusPassages}
        onRefreshProfile={async () => setProfile(await api.getHardwareProfile())}
      />

      {toast && (
        <div className="pointer-events-none fixed bottom-4 left-1/2 z-[900] -translate-x-1/2 rounded-lg border border-studio-border bg-studio-panel px-3 py-2 text-xs text-studio-strong shadow-pop animate-pop">
          {toast}
        </div>
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------------------------
// Small header/toolbar pieces
// ---------------------------------------------------------------------------------------------

const EnginePill: React.FC<{ engine: EngineStatus; onClick: () => void }> = ({ engine, onClick }) => {
  const { state, modelName, runner, error } = engine;
  const dot =
    state === 'ready' || state === 'external' ? 'text-emerald-400'
      : state === 'loading' || state === 'idle' ? 'text-amber-400 animate-pulse'
        : 'text-red-400';
  const label =
    state === 'ready' ? modelName
      : state === 'external' ? `${modelName ?? 'Model'} · ${runner}`
        : state === 'loading' ? `Loading ${modelName ?? 'model'}…`
          : state === 'idle' ? 'Starting…'
            : state === 'no_model' ? 'No model'
              : 'Model error';
  const tip =
    state === 'ready' ? 'Running on this Mac. Nothing leaves your computer.'
      : state === 'external' ? `Using ${runner} on this Mac`
        : error || 'Open models';
  return (
    <Tip label={tip}>
      <button onClick={onClick} className="flex max-w-[240px] items-center gap-1.5 rounded-md px-2 py-1 text-xs text-studio-text hover:bg-studio-card">
        <Circle className={`h-2 w-2 shrink-0 fill-current ${dot}`} />
        <span className="truncate">{label}</span>
      </button>
    </Tip>
  );
};

const SaveIndicator: React.FC<{ state: SaveState }> = ({ state }) => (
  <Tip label={state === 'saved' ? 'Saved' : state === 'saving' ? 'Saving…' : 'Unsaved changes'} kbd={state === 'unsaved' ? '⌘S' : undefined}>
    <span className="flex h-7 w-7 items-center justify-center text-studio-muted">
      {state === 'saved' ? <Check className="h-3.5 w-3.5" /> : state === 'saving' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Circle className="h-2 w-2 fill-current" />}
    </span>
  </Tip>
);

function Segmented<T extends string>({
  value, onChange, options, iconOnly,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string; icon?: React.ReactNode }[];
  iconOnly?: boolean;
}) {
  return (
    <div className="flex items-center rounded-md border border-studio-border bg-studio-card/60 p-0.5">
      {options.map((o) => {
        const btn = (
          <button
            key={o.value}
            onClick={() => onChange(o.value)}
            className={`flex items-center gap-1 rounded px-2 py-0.5 text-xs transition-colors ${
              value === o.value ? 'bg-studio-panel text-studio-strong shadow-sm' : 'text-studio-muted hover:text-studio-text'
            }`}
          >
            {o.icon}
            {!iconOnly && o.label}
          </button>
        );
        return iconOnly ? <Tip key={o.value} label={o.label}>{btn}</Tip> : btn;
      })}
    </div>
  );
}

export default App;
