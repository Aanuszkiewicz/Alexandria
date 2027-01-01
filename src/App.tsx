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
import { UpdateNotice } from './components/common/UpdateNotice';
import { ConfirmDialog, confirmDelete } from './components/common/ConfirmDialog';
import { ProfileModal, SettingsTab } from './components/profile/ProfileModal';
import { SetupScreen, loadSetupState, needsSetup } from './components/setup/SetupScreen';
import { IconButton, Tip } from './components/common/Tooltip';
import {
  ChatSummary, CitationEvidence, EngineStatus, FullArticleRecord,
  HardwareProfile, NotebookSummary, PinnedSource, ProjectNote, SourceScope, UserSource,
} from './types';
import { api } from './services/tauri';
import { useTheme } from './lib/theme';
import { DragPayload } from './lib/dnd';
import { resolveLink } from './lib/noteLinks';
import { noteBody, uniqueTitle } from './lib/noteRequest';
import { chatStore, draftKey, NoteSaver, selectEvidence, uid, useChats } from './lib/chatStore';

const WELCOME_MARKDOWN = `# My first notebook

Ask a question in the chat on the right. Answers cite your library like this [1] — hover a number to see the passage.

- **Pin sources** on the left to focus the chat on them.
- **Drag** a note or source into the chat to use it as context.
- Select text here to **cite** or **verify** it.
`;

type DocRef = { kind: 'notebook' | 'note'; id: string };
type ActiveSource = { title: string; /** Set for the user's own sources. */ sourceId?: string; evidence?: CitationEvidence; article?: FullArticleRecord; mode: 'passage' | 'full' };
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

export const App: React.FC = () => {
  const theme = useTheme();

  // ------------------------------------------------------------------ core state
  const [booting, setBooting] = useState(true);
  const [notebooks, setNotebooks] = useState<NotebookSummary[]>([]);
  const [notebookId, setNotebookId] = useState<string>('');
  const [notes, setNotes] = useState<ProjectNote[]>([]);
  const [pins, setPins] = useState<PinnedSource[]>([]);
  const [userSources, setUserSources] = useState<UserSource[]>([]);
  const threadId = useChats((s) => s.activeId);
  const evidence = useChats(selectEvidence(notebookId));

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

  const [chatCollapsed, setChatCollapsed] = useState(() => localStorage.getItem(LS.chatCollapsed) === 'true');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => localStorage.getItem(LS.sidebarCollapsed) === 'true');
  const [notebooksOpen, setNotebooksOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab | null>(null);
  const [chatListOpen, setChatListOpen] = useState(false);
  const [setupOpen, setSetupOpen] = useState(false);
  const [bootError, setBootError] = useState<string | null>(null);

  const [profile, setProfile] = useState<HardwareProfile | null>(null);
  const [engine, setEngine] = useState<EngineStatus>({ state: 'idle' });
  const [corpusPassages, setCorpusPassages] = useState(0);
  const [libraryTitle, setLibraryTitle] = useState<string>();
  const [toast, setToast] = useState<string | null>(null);

  // Refs mirror state for async callbacks that must not see stale values.
  const docRef = useRef(doc);
  const pendingSave = useRef<{ doc: DocRef; content: string } | null>(null);
  const saveTimer = useRef<number | null>(null);
  const toastTimer = useRef<number | null>(null);
  const notebookIdRef = useRef(notebookId);
  useEffect(() => { docRef.current = doc; }, [doc]);
  useEffect(() => { notebookIdRef.current = notebookId; }, [notebookId]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 3200);
  }, []);

  useEffect(() => { api.onSaveFailure(showToast); }, [showToast]);

  const refreshLibrary = useCallback(async () => {
    const st = await api.getLibraryStatus();
    setCorpusPassages(st.passages);
    setLibraryTitle(st.title);
  }, []);

  // Persist small UI preferences
  useEffect(() => { localStorage.setItem(LS.grounded, String(grounded)); }, [grounded]);
  useEffect(() => { localStorage.setItem(LS.think, String(think)); }, [think]);
  useEffect(() => { localStorage.setItem(LS.chatCollapsed, String(chatCollapsed)); }, [chatCollapsed]);
  useEffect(() => { localStorage.setItem(LS.sidebarCollapsed, String(sidebarCollapsed)); }, [sidebarCollapsed]);
  useEffect(() => { localStorage.setItem(LS.viewMode, viewMode); }, [viewMode]);
  useEffect(() => { if (notebookId) localStorage.setItem(LS.scope(notebookId), scope); }, [scope, notebookId]);
  useEffect(() => {
    const t = threadId ? chatStore.get().threads[threadId] : undefined;
    if (t) localStorage.setItem(LS.thread(t.notebookId), t.id);
  }, [threadId]);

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
    let ok = true;
    if (pending.doc.kind === 'notebook') {
      const nb = notebooksRef.current.find((n) => n.id === pending.doc.id);
      if (nb) {
        ok = await api.saveNotebook({ id: nb.id, title: nb.title, content: pending.content, created_at: nb.createdAt, updated_at: ts });
        setNotebooks((prev) => prev.map((n) => (n.id === nb.id ? { ...n, content: pending.content, updatedAt: ts } : n)));
      }
    } else {
      const note = notesRef.current.find((n) => n.id === pending.doc.id);
      if (note) {
        const updated = { ...note, content: pending.content, updatedAt: new Date(ts).toISOString() };
        ok = await api.saveNote(updated);
        setNotes((prev) => prev.map((n) => (n.id === note.id ? updated : n)));
      }
    }
    // Not saved: keep the edit so the next save (typing, ⌘S, leaving the page) retries it.
    if (!ok && !pendingSave.current) pendingSave.current = pending;
    setSaveState(pendingSave.current ? 'unsaved' : 'saved');
  }, []);

  const handleEditorChange = useCallback((content: string) => {
    setDocContent(content);
    pendingSave.current = { doc: docRef.current, content };
    setSaveState('unsaved');
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => { flushSave(); }, 250);
  }, [flushSave]);

  // Flush on window close / reload
  useEffect(() => {
    const onUnload = () => { flushSave(); };
    window.addEventListener('beforeunload', onUnload);
    window.addEventListener('blur', onUnload);
    return () => { window.removeEventListener('beforeunload', onUnload); window.removeEventListener('blur', onUnload); };
  }, [flushSave]);

  // ------------------------------------------------------------------ loading a notebook
  const loadSeq = useRef(0);
  /** Notes saved from chats since the app opened, until they're deleted. */
  const chatNotes = useRef(new Map<string, ProjectNote>());
  const loadNotebook = useCallback(async (id: string, list: NotebookSummary[], openChatId?: string) => {
    const nb = list.find((n) => n.id === id) ?? list[0];
    if (!nb) return;
    const seq = ++loadSeq.current;
    const [record, nbNotes, nbPins, nbSources] = await Promise.all([
      api.loadNotebook(nb.id),
      api.listNotes(nb.id),
      api.listPins(nb.id),
      api.listUserSources(nb.id),
      chatStore.loadNotebook(nb.id),
    ]);
    if (seq !== loadSeq.current) return; // another notebook was opened meanwhile

    const savedThread = localStorage.getItem(LS.thread(nb.id));
    setNotebookId(nb.id);
    localStorage.setItem(LS.lastNotebook, nb.id);
    // A note saved from a chat while this was loading isn't in the list yet.
    const late = [...chatNotes.current.values()].filter((n) => n.notebookId === nb.id && !nbNotes.some((x) => x.id === n.id));
    setNotes(applyOrder([...late, ...nbNotes], LS.order('notes', nb.id)));
    setPins(applyOrder(nbPins, LS.order('pins', nb.id)));
    setUserSources(nbSources);
    chatStore.open(chatStore.latestIn(nb.id, openChatId ?? savedThread));
    setScope((localStorage.getItem(LS.scope(nb.id)) as SourceScope) || 'all');
    setActiveSource(null);
    setDoc({ kind: 'notebook', id: nb.id });
    setDocContent(record?.content ?? nb.content ?? '');
    setSaveState('saved');
  }, []);

  // ------------------------------------------------------------------ boot
  const boot = useCallback(() => {
    setBootError(null);
    (async () => {
      // None of these hold up the window: notebooks open first.
      api.getHardwareProfile().then(setProfile);
      refreshLibrary();
      chatStore.refreshSummaries();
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
    })().catch((e) => setBootError(String(e)));
  }, [loadNotebook, refreshLibrary]);
  useEffect(boot, [boot]);

  // A library can finish installing after the setup screen was closed.
  useEffect(() => {
    if (corpusPassages > 0 || !api.isNative) return;
    const t = window.setInterval(refreshLibrary, 5000);
    return () => window.clearInterval(t);
  }, [corpusPassages, refreshLibrary]);

  // Engine status is pushed as it changes; the slow poll is a safety net.
  useEffect(() => {
    let cancelled = false;
    let timer: number;
    api.watchEngine((st) => { if (!cancelled) setEngine(st); });
    const tick = async () => {
      const st = await api.getEngineStatus();
      if (cancelled) return;
      setEngine(st);
      timer = window.setTimeout(tick, 8000);
    };
    tick();
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, []);

  // ------------------------------------------------------------------ notebooks
  const switchNotebook = async (id: string, openChatId?: string) => {
    if (id === notebookId) return;
    await flushSave();
    try {
      await loadNotebook(id, notebooksRef.current, openChatId);
    } catch (e) {
      showToast(`Couldn't open that notebook: ${e}`);
    }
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
    await chatStore.forgetNotebook(id);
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
    try {
      if (next.kind === 'notebook') {
        content = (await api.loadNotebook(next.id))?.content ?? '';
      } else {
        const local = notesRef.current.find((n) => n.id === next.id);
        content = local?.content ?? (await api.getNote(next.id))?.content ?? '';
      }
    } catch (e) {
      // Opening it empty would let the next keystroke save it empty.
      showToast(`Couldn't open that page: ${e}`);
      return;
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

  const hasUnsavedEdit = (id: string) => pendingSave.current?.doc.kind === 'note' && pendingSave.current.doc.id === id;

  /** Save an answer as a note, in the notebook it was asked in, without leaving the open page. */
  const saveChatNote: NoteSaver = async (nb, wanted, markdown, replaces) => {
    const here = () => notebookIdRef.current === nb;
    const old = replaces ? (here() ? notesRef.current.find((n) => n.id === replaces.id) : await api.getNote(replaces.id)) : undefined;
    if (old && old.updatedAt === replaces?.savedAt && !hasUnsavedEdit(old.id)) {
      const updated = { ...old, content: noteBody(old.title, markdown), updatedAt: new Date().toISOString() };
      if (!(await api.saveNote(updated))) throw new Error('The note could not be saved.');
      if (here()) setNotes((prev) => prev.map((n) => (n.id === old.id ? updated : n)));
      if (docRef.current.kind === 'note' && docRef.current.id === old.id) setDocContent(updated.content);
      return { id: old.id, title: old.title, savedAt: updated.updatedAt };
    }
    const title = uniqueTitle(wanted, (here() ? notesRef.current : await api.listNotes(nb)).map((n) => n.title));
    const note: ProjectNote = {
      id: uid('note'), title, filename: `${title}.md`, content: noteBody(title, markdown), updatedAt: new Date().toISOString(), notebookId: nb,
    };
    chatNotes.current.set(note.id, note);
    if (!(await api.saveNote(note))) {
      chatNotes.current.delete(note.id);
      throw new Error('The note could not be saved.');
    }
    if (here()) {
      setNotes((prev) => {
        if (prev.some((n) => n.id === note.id)) return prev;
        const next = [note, ...prev];
        saveOrder(next, LS.order('notes', nb));
        return next;
      });
    }
    return { id: note.id, title, savedAt: note.updatedAt };
  };
  const saveChatNoteRef = useRef(saveChatNote);
  saveChatNoteRef.current = saveChatNote;
  useEffect(() => {
    chatStore.saveNote = (...args) => saveChatNoteRef.current(...args);
    return () => { chatStore.saveNote = null; };
  }, []);

  const openChatNote = (id: string) => {
    if (notesRef.current.some((n) => n.id === id)) openDoc({ kind: 'note', id });
    else showToast('That note was deleted');
  };

  const undoChatNote = async (id: string, savedAt: string) => {
    const note = notesRef.current.find((n) => n.id === id);
    const edited = note && (note.updatedAt !== savedAt || hasUnsavedEdit(id));
    if (edited && !(await confirmDelete(`Delete the note “${note.title}”?`, 'You’ve changed it since it was created. This can’t be undone.'))) return;
    await deleteNote(id);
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
    const updated = { ...note, title: clean, filename: `${clean}.md`, content, updatedAt: new Date().toISOString() };
    await api.saveNote(updated);
    await chatStore.renameNote(id, clean);
    setNotes((prev) => prev.map((n) => (n.id === id ? updated : n)));
    if (isOpen && content !== body) setDocContent(content);
  };

  const moveNote = async (id: string, folder: string | undefined) => {
    const note = notesRef.current.find((n) => n.id === id);
    if (!note) return;
    const updated = { ...note, folder, content: doc.id === id ? docContent : note.content, updatedAt: new Date().toISOString() };
    await api.saveNote(updated);
    setNotes((prev) => prev.map((n) => (n.id === id ? updated : n)));
  };

  const deleteNote = async (id: string) => {
    // Drop any unsaved edit for this note so it isn't written back after deletion.
    if (pendingSave.current?.doc.kind === 'note' && pendingSave.current.doc.id === id) {
      pendingSave.current = null;
      if (saveTimer.current) window.clearTimeout(saveTimer.current);
    }
    chatNotes.current.delete(id);
    await api.deleteNote(id);
    setNotes((prev) => prev.filter((n) => n.id !== id));
    chatStore.dropAttachment(id);
    await chatStore.forgetNote(id);
    if (doc.kind === 'note' && doc.id === id) {
      const content = notebooksRef.current.find((n) => n.id === notebookId)?.content ?? '';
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

  // ------------------------------------------------------------------ the user's own sources
  const refreshSources = useCallback(async () => {
    const list = await api.listUserSources(notebookId);
    if (notebookIdRef.current === notebookId) setUserSources(list);
  }, [notebookId]);

  // Follow background indexing while there's some left to do.
  const indexing = userSources.some((s) => s.embedded < s.passages);
  useEffect(() => {
    if (!indexing) return;
    const t = window.setInterval(refreshSources, 2000);
    return () => window.clearInterval(t);
  }, [indexing, refreshSources]);

  const addSources = async (files: File[]) => {
    const readable = files.filter((f) => /\.(pdf|md|markdown|txt)$/i.test(f.name));
    if (!readable.length) {
      showToast('Sources can be .pdf, .md or .txt files');
      return;
    }
    let added = 0;
    for (const f of readable) {
      try {
        await api.addUserSource(notebookId, f.name, new Uint8Array(await f.arrayBuffer()));
        added += 1;
        await refreshSources();
      } catch (e) {
        showToast(String(e));
      }
    }
    if (added === readable.length) showToast(added === 1 ? `Added ${readable[0].name}` : `Added ${added} sources`);
  };

  /** Make a note searchable as a source (a copy; doing it again updates the copy). */
  const noteToSource = async (id: string) => {
    const note = notesRef.current.find((n) => n.id === id);
    if (!note) return;
    const content = doc.id === id ? docContent : note.content ?? '';
    try {
      await api.addUserSource(notebookId, `${note.title}.md`, new TextEncoder().encode(content), note.id);
      await refreshSources();
      showToast(`“${note.title}” is now a source`);
    } catch (e) {
      showToast(String(e));
    }
  };

  const removeSource = async (id: string) => {
    await api.deleteUserSource(id);
    setActiveSource((s) => (s?.sourceId === id ? null : s));
    await refreshSources();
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

  const openUserSource = useCallback(async (id: string, title: string, ev?: CitationEvidence) => {
    const article = await api.getUserSource(id);
    setActiveSource({ title: article.title || title, sourceId: id, evidence: ev, article, mode: ev ? 'passage' : 'full' });
  }, []);

  const openCitation = useCallback(
    (ev: CitationEvidence) => (ev.sourceId ? openUserSource(ev.sourceId, ev.articleTitle, ev) : openSource(ev.articleTitle, ev)),
    [openSource, openUserSource]
  );
  const openWikiLink = (title: string) => {
    const to = resolveLink(title, {
      notes: notesRef.current,
      notebook: notebooksRef.current.find((n) => n.id === notebookId),
      sources: userSources,
      openId: doc.id,
    });
    if (to.kind === 'article') openSource(to.title);
    else if (to.kind === 'source') openUserSource(to.id, to.title);
    else openDoc({ kind: to.kind, id: to.id });
  };

  // ------------------------------------------------------------------ attachments
  const attach = async (payload: DragPayload) => {
    setChatCollapsed(false);
    const key = draftKey(threadId, notebookId);
    if (chatStore.get().attachments[key]?.some((a) => a.id === payload.id)) return;
    let content = '';
    let title = payload.title;
    if (payload.kind === 'note') {
      if (payload.id === doc.id) content = docContent;
      else if (payload.id === notebookId) content = notebooksRef.current.find((n) => n.id === notebookId)?.content ?? '';
      else content = notesRef.current.find((n) => n.id === payload.id)?.content ?? '';
    } else {
      const article = await (payload.sourceId ? api.getUserSource(payload.sourceId) : api.getFullArticle(payload.title));
      if (!article.found) {
        showToast(`"${payload.title}" isn't in your library`);
        return;
      }
      title = article.title;
      content = article.fullText;
    }
    chatStore.setAttachments(key, (prev) => [...prev, { id: payload.id, kind: payload.kind, title, content }]);
  };

  // ------------------------------------------------------------------ chat
  /** Open a chat from any notebook; moves to its notebook if needed. Answers elsewhere carry on. */
  const openChat = async (chat: ChatSummary) => {
    setChatCollapsed(false);
    if (chat.notebookId === notebookId) chatStore.open(chat.id);
    else await switchNotebook(chat.notebookId, chat.id);
  };

  /** Next/previous chat in this notebook, in the order the chat list shows. */
  const stepChat = (by: 1 | -1) => {
    const mine = chatStore.get().summaries.filter((s) => s.notebookId === notebookId);
    if (!mine.length) return;
    const at = mine.findIndex((s) => s.id === threadId);
    chatStore.open(mine[at === -1 ? 0 : (at + by + mine.length) % mine.length].id);
  };

  const ask = (query: string, regenerate = false) => chatStore.send({
    notebookId, query, grounded, think, pinTitles: pins.map((p) => p.title), onlyMySources: scope === 'pinned', regenerate,
  });

  const insertIntoDoc = (text: string) => {
    setActiveSource(null);
    const next = docContent.trim() ? `${docContent.trimEnd()}\n\n${text.trim()}\n` : `${text.trim()}\n`;
    handleEditorChange(next);
    flushSave();
    showToast('Added to note');
  };

  // ------------------------------------------------------------------ keyboard shortcuts
  const stepChatRef = useRef(stepChat);
  stepChatRef.current = stepChat;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'j') { e.preventDefault(); setChatCollapsed((c) => !c); }
      if (mod && !e.shiftKey && e.key.toLowerCase() === 'k') { e.preventDefault(); setChatCollapsed(false); setChatListOpen((o) => !o); }
      if (mod && !e.shiftKey && e.key.toLowerCase() === 'n') { e.preventDefault(); setChatCollapsed(false); chatStore.open(null); }
      if (mod && e.shiftKey && (e.code === 'BracketLeft' || e.code === 'BracketRight')) { e.preventDefault(); stepChatRef.current(e.code === 'BracketRight' ? 1 : -1); }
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
      .map((e) => ({ index: e.index, articleTitle: e.articleTitle, sectionPath: e.sectionPath, own: !!e.sourceId }));
    try {
      const path = await api.exportMarkdown(docTitle, docContent, sources);
      showToast(`Saved to ${path.replace(/^.*\/Downloads\//, 'Downloads/')}`);
    } catch (e) {
      showToast(String(e));
    }
  };
  const isPinned = (title: string) => pins.some((p) => p.title.toLowerCase() === title.toLowerCase());

  if (booting) {
    return bootError ? (
      <div className="flex h-screen w-screen flex-col items-center justify-center gap-3 bg-studio-bg p-8 text-center">
        <p className="text-sm font-medium text-studio-strong">Your notebooks couldn't be opened</p>
        <p className="max-w-md select-text text-xs text-studio-muted">{bootError}</p>
        <p className="max-w-md text-xs text-studio-muted">Nothing was changed. If another copy of Alexandria is open, close it first.</p>
        <button onClick={boot} className="rounded-lg bg-studio-accent px-4 py-2 text-xs font-medium text-white hover:opacity-90">Try again</button>
      </div>
    ) : (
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
          <EnginePill engine={engine} onClick={() => setSettingsTab('models')} />
          <IconButton label={theme.isDark ? 'Light mode' : 'Dark mode'} onClick={theme.toggle}>
            {theme.isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </IconButton>
          <IconButton label="Models & system" onClick={() => setSettingsTab('models')}>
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
            libraryTitle={libraryTitle}
            onChooseLibrary={() => setSettingsTab('library')}
            userSources={userSources}
            activeSourceId={activeSource?.sourceId}
            onAddSources={addSources}
            onOpenUserSource={openUserSource}
            onRemoveSource={removeSource}
            onNoteToSource={noteToSource}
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
                    onClick={() => attach({ kind: 'article', id: activeSource.sourceId ?? `article:${activeSource.title}`, title: activeSource.title, sourceId: activeSource.sourceId })}
                  >
                    <MessageSquarePlus className="h-4 w-4" />
                  </IconButton>
                  {!activeSource.sourceId && <IconButton
                    label={isPinned(activeSource.title) ? 'Unpin source' : 'Pin source'}
                    active={isPinned(activeSource.title)}
                    onClick={() => togglePin(activeSource.title)}
                  >
                    {isPinned(activeSource.title) ? <BookmarkCheck className="h-4 w-4" /> : <Bookmark className="h-4 w-4" />}
                  </IconButton>}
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
              own={!!activeSource.sourceId}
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
              onRegisterEvidence={(ev) => chatStore.register(notebookId, [ev])[0].index}
              notebookId={notebookId}
            />
          )}
        </main>

        <ResearchChat
          notebookId={notebookId}
          notebooks={notebooks}
          listOpen={chatListOpen}
          onListOpenChange={setChatListOpen}
          onOpenChat={openChat}
          onSend={ask}
          onAddSources={addSources}
          onInsert={insertIntoDoc}
          onOpenNote={openChatNote}
          onUndoNote={undoChatNote}
          onCitationClick={openCitation}
          hasOwnSources={userSources.length > 0}
          evidenceRegistry={evidence}
          grounded={grounded}
          onGroundedChange={setGrounded}
          think={think}
          onThinkChange={setThink}
          engine={engine}
          onOpenModels={() => setSettingsTab('models')}
          scope={scope}
          pins={pins}
          onAttach={attach}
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
          onChooseModel={() => setSettingsTab('models')}
          onReady={refreshLibrary}
        />
      )}

      <ProfileModal
        tab={settingsTab}
        onTabChange={setSettingsTab}
        onLibraryChanged={refreshLibrary}
        onClose={() => setSettingsTab(null)}
        profile={profile}
        engine={engine}
        onEngineChange={setEngine}
        corpusPassages={corpusPassages}
        onRefreshProfile={async () => setProfile(await api.getHardwareProfile())}
      />

      <UpdateNotice />
      <ConfirmDialog />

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
