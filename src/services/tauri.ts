import { invoke, isTauri, Channel } from '@tauri-apps/api/core';
import {
  HardwareProfile,
  PinnedSource,
  CitationEvidence, ContextUse,
  ModelOption,
  RunnerInfo,
  EngineStatus,
  ProjectNote,
  NotebookSummary,
  ChatThread,
  FullArticleRecord,
  SearchModelsStatus,
  LibraryStatus,
  LibraryOption,
  UserSource,
  ChatSummary,
  AppUpdate,
} from '../types';

/**
 * Typed bridge to the Rust backend. Outside Tauri (plain `npm run dev`) every call falls back to a
 * small in-memory mock so the UI can be developed and screenshotted in a browser.
 */

interface GroundedChunkResult {
  chunk_id: number;
  article_id: number;
  article_title: string;
  section_path: string;
  stratum: number;
  text: string;
  rrf_score: number;
  source_id?: string | null;
}

export interface NotebookRecord {
  id: string;
  title: string;
  content: string;
  created_at: number;
  updated_at: number;
}

export interface StreamHandlers {
  onToken: (t: string) => void;
  onReasoning?: (t: string) => void;
  onStatus?: (s: 'queued' | 'loading' | 'writing') => void;
  onModel?: (name: string) => void;
  /** Discard what was streamed so far; the answer starts over (e.g. the model was switched). */
  onRestart?: () => void;
  /** How the prompt fills the context window. Sent again if the answer starts over. */
  onContext?: (use: ContextUse) => void;
  /** Tokens really used, once the answer is finished. */
  onUsage?: (counted: { prompt: number; answer: number }) => void;
  /** The answer reached the length limit. */
  onCutShort?: () => void;
}

const auditRequest = (id: string, claim: string, sources: CitationEvidence[]) => ({
  id, claim, sources: sources.map((s) => ({ title: s.articleTitle, section: s.sectionPath, text: s.text })),
});

export interface StreamResult {
  error?: string;
}

const toEvidence = (r: GroundedChunkResult, i: number): CitationEvidence => ({
  index: i + 1,
  chunkId: `chunk_${r.chunk_id}`,
  articleId: r.article_id,
  articleTitle: r.article_title,
  sectionPath: r.section_path,
  text: r.text,
  score: r.rrf_score,
  stratum: (r.stratum === 0 ? 0 : 1) as 0 | 1,
  sourceId: r.source_id ?? undefined,
});

const fromEvidence = (p: CitationEvidence): GroundedChunkResult => ({
  chunk_id: parseInt(p.chunkId.replace('chunk_', ''), 10) || 0,
  article_id: p.articleId,
  article_title: p.articleTitle,
  section_path: p.sectionPath,
  stratum: p.stratum,
  text: p.text,
  rrf_score: p.score,
  source_id: p.sourceId ?? null,
});

const toNote = (r: any): ProjectNote => ({
  id: r.id,
  title: r.title,
  filename: r.filename,
  content: r.content,
  updatedAt: r.updated_at,
  folder: r.folder || undefined,
  notebookId: r.notebook_id || undefined,
});

const toModel = (m: any): ModelOption => ({
  id: m.id,
  name: m.name,
  family: m.family,
  tier: m.tier,
  filename: m.filename,
  downloadUrl: m.download_url,
  sizeGb: m.size_gb,
  quantization: m.quantization,
  contextWindow: m.context_window,
  minRamGb: m.min_ram_gb,
  reasoning: m.reasoning,
  bestFor: m.best_for,
  legacy: m.legacy,
  isDownloaded: m.is_downloaded,
  isActive: m.is_active,
  isRecommended: m.is_recommended,
  isDownloading: m.is_downloading,
  downloadProgressPct: m.download_progress_pct ?? undefined,
  downloadError: m.download_error ?? undefined,
});

const toEngine = (s: any): EngineStatus => ({
  state: s.state,
  modelId: s.model_id ?? undefined,
  modelName: s.model_name ?? undefined,
  runner: s.runner ?? undefined,
  port: s.port ?? undefined,
  contextWindow: s.context_window ?? undefined,
  reasoning: s.reasoning ?? undefined,
  error: s.error ?? undefined,
});

async function safe<T>(fn: () => Promise<T>, fallback: T, label: string): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    console.error(`${label} failed:`, err);
    return fallback;
  }
}

let reportSaveFailure: (msg: string) => void = () => {};

/** For writes: false (and a message to the user) when the change wasn't saved. */
async function saved(fn: () => Promise<unknown>, label: string): Promise<boolean> {
  try {
    await fn();
    return true;
  } catch (err) {
    console.error(`${label} failed:`, err);
    reportSaveFailure(`Couldn't save: ${err}`);
    return false;
  }
}

export const api = {
  isNative: isTauri(),

  /** Called with a message whenever a change couldn't be saved. */
  onSaveFailure(fn: (msg: string) => void) { reportSaveFailure = fn; },

  // ------------------------------------------------------------------ hardware & engine
  async getHardwareProfile(): Promise<HardwareProfile> {
    if (!isTauri()) return mock.profile;
    return safe(async () => {
      const r = await invoke<any>('get_hardware_profile');
      return {
        tier: r.tier,
        totalRamGb: r.total_ram_gb,
        cpuCores: r.cpu_cores,
        accelerator: r.accelerator,
        chipName: r.chip_name,
        generatorModel: r.generator_model,
        quantization: r.quantization,
        contextWindow: r.context_window,
        gpuLayers: r.gpu_layers,
        rerankerEngine: r.reranker_engine,
      };
    }, mock.profile, 'get_hardware_profile');
  },

  async getEngineStatus(): Promise<EngineStatus> {
    if (!isTauri()) return { state: 'ready', modelId: 'qwen3.5-9b', modelName: 'Qwen3.5 9B', runner: 'Built-in', contextWindow: 32768, reasoning: 'toggle' };
    return safe(async () => toEngine(await invoke('get_engine_status')), { state: 'idle' }, 'get_engine_status');
  },

  /** Get engine status now and on every change. */
  watchEngine(onChange: (s: EngineStatus) => void) {
    if (!isTauri()) return;
    const channel = new Channel<any>();
    channel.onmessage = (s) => onChange(toEngine(s));
    invoke('watch_engine', { onChange: channel }).catch((e) => console.error('watch_engine failed:', e));
  },

  async listModels(): Promise<ModelOption[]> {
    if (!isTauri()) return mock.models;
    return safe(async () => (await invoke<any[]>('list_available_models')).map(toModel), [], 'list_available_models');
  },

  async downloadModel(modelId: string): Promise<void> {
    if (!isTauri()) return;
    await invoke('download_model', { modelId });
  },

  /** Stop a download. `keep` (pause) leaves what's downloaded, so starting again resumes. */
  async cancelModelDownload(modelId: string, keep = false): Promise<void> {
    if (!isTauri()) return;
    await invoke('cancel_model_download', { modelId, keep });
  },

  async deleteModel(modelId: string): Promise<void> {
    if (!isTauri()) return;
    await invoke('delete_model', { modelId });
  },

  async switchModel(modelId: string): Promise<string> {
    if (!isTauri()) return modelId;
    return invoke<string>('switch_active_model', { modelId });
  },

  async checkRunners(): Promise<RunnerInfo[]> {
    if (!isTauri()) return [{ name: 'Built-in (llama.cpp)', port: 51607, isOnline: true, activeModel: 'Qwen3.5 9B' }];
    return safe(async () => (await invoke<any[]>('check_inference_runners')).map((r) => ({
      name: r.name,
      port: r.port,
      isOnline: r.is_online,
      latencyMs: r.latency_ms ?? undefined,
      activeModel: r.active_model ?? undefined,
    })), [], 'check_inference_runners');
  },

  // ------------------------------------------------------------------ library
  async searchCorpus(query: string, topK = 5, pinnedTitles: string[] = [], restrictToPinned = false, notebookId?: string): Promise<CitationEvidence[]> {
    if (!isTauri()) return mock.search(query, topK);
    // Throws on failure: returning nothing would read as "no matching sources".
    const results = await invoke<GroundedChunkResult[]>('search_corpus', {
      request: { query, top_k: topK, pinned_articles: pinnedTitles, restrict_to_pinned: restrictToPinned, notebook_id: notebookId ?? null },
    });
    return results.map(toEvidence);
  },

  async searchTitles(query: string, limit = 8): Promise<string[]> {
    if (!isTauri()) {
      const q = query.toLowerCase();
      return mock.articles.map((a) => a.title).filter((t) => t.toLowerCase().includes(q)).slice(0, limit);
    }
    return safe(() => invoke<string[]>('search_titles', { query, limit }), [], 'search_titles');
  },

  async getSearchModelsStatus(): Promise<SearchModelsStatus> {
    const none: SearchModelsStatus = { embedderInstalled: false, rerankerInstalled: false, semanticSearchActive: false, totalBytes: 0, isInstalling: false, progressPct: 0 };
    if (!isTauri()) return none;
    return safe(async (): Promise<SearchModelsStatus> => {
      const r = await invoke<any>('get_search_models_status');
      return {
        embedderInstalled: r.embedder_installed,
        rerankerInstalled: r.reranker_installed,
        semanticSearchActive: r.semantic_search_active,
        totalBytes: r.total_bytes,
        isInstalling: r.is_installing,
        progressPct: r.progress_pct,
        error: r.error ?? undefined,
      };
    }, none, 'get_search_models_status');
  },

  async installSearchModels(): Promise<void> {
    if (!isTauri()) return;
    await invoke('install_search_models');
  },

  async pauseSearchModels(): Promise<void> {
    if (!isTauri()) return;
    await invoke('pause_search_models');
  },

  async getLibraryStatus(): Promise<LibraryStatus> {
    const none: LibraryStatus = { installed: !isTauri(), title: 'Wikipedia Small', options: isTauri() ? [] : mock.libraries, passages: 0, availableTitle: '', availableBytes: 0, availableDownloadable: false, availableBundled: false, stage: 'idle', bytesDone: 0, bytesTotal: 0 };
    if (!isTauri()) return none;
    return safe(async (): Promise<LibraryStatus> => {
      const r = await invoke<any>('get_library_status');
      const i = r.info;
      return {
        installed: r.installed,
        info: i ? { id: i.id, title: i.title, description: i.description, articleCount: i.article_count, passageCount: i.passage_count, source: i.source, sourceRetrieved: i.source_retrieved, license: i.license } : undefined,
        title: r.title ?? undefined,
        options: r.options.map((o: any): LibraryOption => ({
          id: o.id, title: o.title, description: o.description, passages: o.passages ?? undefined, isInstalled: o.is_installed,
          isActive: o.is_active, isAvailable: o.is_available, comingSoon: o.coming_soon, canDelete: o.can_delete, bytes: o.bytes, problem: o.problem ?? undefined,
        })),
        installingId: r.progress.id || undefined,
        passages: r.passages,
        availableId: r.available_id,
        availableTitle: r.available_title,
        availableBytes: r.available_bytes,
        availableDownloadable: r.available_downloadable,
        availableBundled: r.available_bundled,
        freeDiskBytes: r.free_disk_bytes ?? undefined,
        damaged: r.damaged ?? undefined,
        stage: r.progress.stage,
        bytesDone: r.progress.bytes_done,
        bytesTotal: r.progress.bytes_total,
        error: r.progress.error ?? undefined,
      };
    }, none, 'get_library_status');
  },

  async installLibrary(id?: string): Promise<void> {
    if (!isTauri()) return;
    await invoke('install_library', { id: id ?? null });
  },

  /** Search this library from now on, in every chat. */
  async selectLibrary(id: string): Promise<void> {
    if (!isTauri()) { mock.libraries.forEach((l) => { l.isActive = l.id === id; }); return; }
    await invoke('select_library', { id });
  },

  async deleteLibrary(id: string): Promise<void> {
    if (!isTauri()) return;
    await invoke('delete_library', { id });
  },

  // ------------------------------------------------------------------ the user's own sources
  async listUserSources(notebookId: string): Promise<UserSource[]> {
    if (!isTauri()) return mock.userSources.filter((s) => s.nb === notebookId);
    return safe(() => invoke<UserSource[]>('list_user_sources', { notebookId }), [], 'list_user_sources');
  },

  /** Add a document. With `noteId` it's a copy of that note, replacing the last one. Throws with a readable reason. */
  async addUserSource(notebookId: string, filename: string, bytes: Uint8Array, noteId?: string): Promise<UserSource> {
    if (!isTauri()) {
      const s = { id: `src_${Date.now()}`, title: filename.replace(/\.[^.]+$/, ''), kind: 'text' as const, passages: 4, embedded: 4, nb: notebookId };
      mock.userSources.push(s);
      return s;
    }
    return invoke<UserSource>('add_user_source', bytes, {
      headers: { 'x-notebook': encodeURIComponent(notebookId), 'x-filename': encodeURIComponent(filename), ...(noteId ? { 'x-note': encodeURIComponent(noteId) } : {}) },
    });
  },

  async deleteUserSource(id: string): Promise<void> {
    if (!isTauri()) { mock.userSources = mock.userSources.filter((s) => s.id !== id); return; }
    await saved(() => invoke('delete_user_source', { id }), 'delete_user_source');
  },

  async getUserSource(id: string): Promise<FullArticleRecord> {
    const empty: FullArticleRecord = { title: '', sections: [], fullText: '', found: false };
    if (!isTauri()) return empty;
    return safe(() => invoke<FullArticleRecord>('get_user_source', { id }), empty, 'get_user_source');
  },

  async cancelLibraryInstall(): Promise<void> {
    if (!isTauri()) return;
    await invoke('cancel_library_install');
  },

  /** Save a note as Markdown in ~/Downloads (with a Sources list for its citations); returns the path. */
  async exportMarkdown(title: string, content: string, sources: { index: number; articleTitle: string; sectionPath: string; own: boolean }[]): Promise<string> {
    if (!isTauri()) {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([content], { type: 'text/markdown' }));
      a.download = `${title || 'Untitled'}.md`;
      a.click();
      return a.download;
    }
    return invoke<string>('export_markdown', {
      title,
      content,
      sources: sources.map((s) => ({ index: s.index, article_title: s.articleTitle, section_path: s.sectionPath, own: s.own })),
    });
  },

  /** Opens Wikipedia / Creative Commons pages in the browser (others are refused). */
  /** Text the user can read, copy and send when something goes wrong. Never sent by the app. */
  async getProblemReport(): Promise<string> {
    if (!isTauri()) return 'Alexandria (browser preview)';
    return invoke<string>('get_problem_report');
  },

  /** A newer version, or null. `force` asks GitHub now, even if the daily check is off. */
  async checkForUpdate(force: boolean): Promise<AppUpdate | null> {
    if (!isTauri()) {
      const mock = localStorage.getItem('mock_update');
      return mock ? { version: mock, url: 'https://github.com/Aanuszkiewicz/Alexandria/releases' } : null;
    }
    return invoke<AppUpdate | null>('check_for_update', { force });
  },

  logUiError(message: string) {
    if (isTauri()) invoke('log_ui_error', { message }).catch(() => {});
  },

  /** Scale the whole window: 1 is normal size. */
  async setZoom(factor: number): Promise<void> {
    if (!isTauri()) { document.documentElement.style.zoom = String(factor); return; }
    await invoke('set_zoom', { factor });
  },

  async openExternal(url: string): Promise<void> {
    if (!isTauri()) { window.open(url, '_blank', 'noopener'); return; }
    await invoke('open_external', { url });
  },

  async getCorpusStats(): Promise<{ passages: number }> {
    if (!isTauri()) return { passages: mock.articles.reduce((n, a) => n + a.sections.length, 0) };
    return safe(() => invoke<{ passages: number }>('get_corpus_stats'), { passages: 0 }, 'get_corpus_stats');
  },

  async getFullArticle(title: string): Promise<FullArticleRecord> {
    const empty: FullArticleRecord = { title, sections: [], fullText: '', found: false };
    if (!isTauri()) {
      const a = mock.articles.find((x) => x.title.toLowerCase() === title.toLowerCase());
      if (!a) return empty;
      return { title: a.title, sections: a.sections, fullText: a.sections.map((s) => `## ${s.sectionPath}\n\n${s.text}`).join('\n\n'), found: true };
    }
    return safe(() => invoke<FullArticleRecord>('get_full_article', { title }), empty, 'get_full_article');
  },

  // ------------------------------------------------------------------ generation
  /**
   * Stream an answer. `passages === null` asks the model directly; an array (possibly empty)
   * grounds the answer in those sources. Errors come back in the result, never thrown.
   */
  async streamChat(
    req: {
      id: string;
      query: string;
      history: Array<{ role: string; content: string }>;
      passages: CitationEvidence[] | null;
      attachment?: { title: string; content: string };
      think?: boolean;
      asNote?: boolean;
    },
    handlers: StreamHandlers
  ): Promise<StreamResult> {
    let error: string | undefined;

    if (!isTauri()) {
      const text = mock.answer(req.passages);
      const size = (s: string) => Math.ceil(s.length / 3.5);
      handlers.onContext?.({
        window: 32768, reserved: 2048, instructions: 600, question: size(req.query),
        sources: size((req.passages ?? []).map((p) => p.text).join('')),
        attachments: size(req.attachment?.content ?? ''),
        history: size(req.history.map((m) => m.content).join('')),
        messagesLeftOut: 0, historyShortened: false, attachmentShortened: false,
      });
      for (const part of text.split(/(\s+)/)) {
        handlers.onToken(part);
        await new Promise((r) => setTimeout(r, 12));
      }
      return {};
    }

    const channel = new Channel<string>();
    channel.onmessage = (raw: string) => {
      let ev: { t: string; v: any };
      try {
        ev = JSON.parse(raw);
      } catch {
        ev = { t: 'token', v: raw };
      }
      if (ev.t === 'token') {
        handlers.onToken(ev.v);
      } else if (ev.t === 'reasoning') {
        handlers.onReasoning?.(ev.v);
      } else if (ev.t === 'error') {
        error = ev.v;
      } else if (ev.t === 'status') {
        handlers.onStatus?.(ev.v as 'queued' | 'loading' | 'writing');
      } else if (ev.t === 'model') {
        handlers.onModel?.(ev.v);
      } else if (ev.t === 'context') {
        handlers.onContext?.(ev.v);
      } else if (ev.t === 'usage') {
        handlers.onUsage?.(ev.v);
      } else if (ev.t === 'length') {
        handlers.onCutShort?.();
      } else if (ev.t === 'restart') {
        handlers.onRestart?.();
      }
    };

    try {
      await invoke('stream_chat', {
        request: {
          id: req.id,
          query: req.query,
          history: req.history,
          passages: req.passages ? req.passages.map(fromEvidence) : null,
          referenced_note: req.attachment ?? null,
          think: !!req.think,
          as_note: !!req.asNote,
        },
        onEvent: channel,
      });
    } catch (err) {
      error = String(err);
    }
    return { error };
  },

  /** Whether the cited passages support a sentence. Throws 'unsupported', 'not_ready', 'stopped' or an error. */
  async checkSentence(id: string, claim: string, sources: CitationEvidence[]): Promise<boolean> {
    if (!isTauri()) { await new Promise((r) => setTimeout(r, 900)); return !/75 essays|chosen by/.test(claim); }
    return invoke<boolean>('check_sentence', { request: auditRequest(id, claim, sources) });
  },

  /** The sentence corrected from its cited passages, or null if no correction holds up. Throws as above. */
  async fixSentence(id: string, claim: string, sources: CitationEvidence[]): Promise<string | null> {
    if (!isTauri()) { await new Promise((r) => setTimeout(r, 1500)); return claim.includes('75 essays') ? claim.replace('75', '85') : null; }
    return invoke<string | null>('fix_sentence', { request: auditRequest(id, claim, sources) });
  },

  async cancelGeneration(id: string): Promise<void> {
    if (!isTauri()) return;
    await invoke('cancel_generation', { id }).catch(() => {});
  },

  // ------------------------------------------------------------------ notebooks
  // Reads of the user's writing throw. An empty result would look like an empty notebook, and the
  // next save would write that over the real one.
  async listNotebooks(): Promise<NotebookSummary[]> {
    if (!isTauri()) return [...mock.notebooks.values()].map((n) => ({ id: n.id, title: n.title, content: n.content, createdAt: n.created_at, updatedAt: n.updated_at }));
    return (await invoke<NotebookRecord[]>('list_notebooks')).map((r) => ({
      id: r.id, title: r.title, content: r.content, createdAt: r.created_at, updatedAt: r.updated_at,
    }));
  },

  async loadNotebook(id: string): Promise<NotebookRecord | null> {
    if (!isTauri()) return mock.notebooks.get(id) ?? null;
    return invoke<NotebookRecord | null>('load_notebook_state', { id });
  },

  async saveNotebook(record: NotebookRecord): Promise<boolean> {
    if (!isTauri()) { mock.notebooks.set(record.id, { ...mock.notebooks.get(record.id), ...record }); return true; }
    return saved(() => invoke('save_notebook_state', { record }), 'save_notebook_state');
  },

  async deleteNotebook(id: string): Promise<void> {
    if (!isTauri()) { mock.notebooks.delete(id); return; }
    await safe(() => invoke('delete_notebook', { id }), undefined, 'delete_notebook');
  },

  // ------------------------------------------------------------------ notes
  async listNotes(notebookId: string): Promise<ProjectNote[]> {
    if (!isTauri()) return [...mock.notes.values()].filter((n) => n.notebookId === notebookId);
    return (await invoke<any[]>('list_project_notes', { notebookId })).map(toNote);
  },

  async saveNote(note: ProjectNote): Promise<boolean> {
    if (!isTauri()) { mock.notes.set(note.id, note); return true; }
    return saved(() => invoke('save_project_note', {
      note: {
        id: note.id,
        title: note.title,
        filename: note.filename,
        content: note.content || '',
        updated_at: note.updatedAt,
        folder: note.folder || null,
        notebook_id: note.notebookId || null,
      },
    }), 'save_project_note');
  },

  async getNote(id: string): Promise<ProjectNote | null> {
    if (!isTauri()) return mock.notes.get(id) ?? null;
    const r = await invoke<any | null>('get_project_note', { id });
    return r ? toNote(r) : null;
  },

  async deleteNote(id: string): Promise<void> {
    if (!isTauri()) { mock.notes.delete(id); return; }
    await safe(() => invoke('delete_project_note', { id }), undefined, 'delete_project_note');
  },

  // ------------------------------------------------------------------ pinned sources
  async listPins(notebookId: string): Promise<PinnedSource[]> {
    if (!isTauri()) return mock.pins.filter((p) => p.nb === notebookId);
    return safe(async () => (await invoke<any[]>('get_pinned_sources', { notebookId })).map((r) => ({
      id: r.id, title: r.title, pinnedAt: r.pinned_at,
    })), [], 'get_pinned_sources');
  },

  async addPin(notebookId: string, title: string): Promise<PinnedSource | null> {
    if (!isTauri()) {
      const p = { id: `pin_${Date.now()}`, title, pinnedAt: new Date().toISOString(), nb: notebookId };
      mock.pins.push(p);
      return p;
    }
    return safe(async () => {
      const r = await invoke<any>('add_pinned_source', { notebookId, title });
      return { id: r.id, title: r.title, pinnedAt: r.pinned_at };
    }, null, 'add_pinned_source');
  },

  async removePin(id: string): Promise<void> {
    if (!isTauri()) { mock.pins = mock.pins.filter((p) => p.id !== id); return; }
    await safe(() => invoke('remove_pinned_source', { id }), undefined, 'remove_pinned_source');
  },

  // ------------------------------------------------------------------ chat threads
  async listThreads(notebookId: string): Promise<ChatThread[]> {
    if (!isTauri()) return mock.threads.filter((t) => t.notebookId === notebookId);
    return (await invoke<any[]>('list_chat_threads', { notebookId })).map((r) => {
      let messages = [];
      try { messages = JSON.parse(r.messages_json); } catch { messages = []; }
      return { id: r.id, notebookId: r.notebook_id, title: r.title, messages, createdAt: r.created_at, updatedAt: r.updated_at };
    });
  },

  /** Every chat in every notebook, newest first, without messages. */
  async listAllChats(): Promise<ChatSummary[]> {
    if (!isTauri()) return mock.threads.map(({ id, notebookId, title, updatedAt }) => ({ id, notebookId, title, updatedAt }));
    return safe(async () => (await invoke<any[]>('list_all_chats')).map((r) => ({
      id: r.id, notebookId: r.notebook_id, title: r.title, updatedAt: r.updated_at,
    })), [], 'list_all_chats');
  },

  async saveThread(thread: ChatThread): Promise<void> {
    if (!isTauri()) {
      mock.threads = [thread, ...mock.threads.filter((t) => t.id !== thread.id)];
      return;
    }
    await saved(() => invoke('save_chat_thread', {
      thread: {
        id: thread.id,
        notebook_id: thread.notebookId,
        title: thread.title,
        messages_json: JSON.stringify(thread.messages),
        created_at: thread.createdAt,
        updated_at: thread.updatedAt,
      },
    }), 'save_chat_thread');
  },

  async deleteThread(id: string): Promise<void> {
    if (!isTauri()) { mock.threads = mock.threads.filter((t) => t.id !== id); return; }
    await safe(() => invoke('delete_chat_thread', { id }), undefined, 'delete_chat_thread');
  },

  // ------------------------------------------------------------------ settings (key/value)
  /** A notebook's numbered citations (JSON). Throws, like the other reads above. */
  async loadEvidence(notebookId: string): Promise<string | null> {
    const key = `evidence:${notebookId}`;
    if (!isTauri()) return localStorage.getItem(`mock_setting_${key}`);
    return invoke<string | null>('get_setting', { key });
  },

  async getSetting(key: string): Promise<string | null> {
    if (!isTauri()) return localStorage.getItem(`mock_setting_${key}`);
    return safe(() => invoke<string | null>('get_setting', { key }), null, 'get_setting');
  },

  async setSetting(key: string, value: string): Promise<void> {
    if (!isTauri()) { localStorage.setItem(`mock_setting_${key}`, value); return; }
    await safe(() => invoke('set_setting', { key, value }), undefined, 'set_setting');
  },
};

// ---------------------------------------------------------------------------------------------
// Browser-only mock (npm run dev without Tauri)
// ---------------------------------------------------------------------------------------------

const mockArticles = [
  {
    title: 'Constitution of the United States',
    sections: [
      { sectionPath: 'Preamble', text: 'We the People of the United States, in Order to form a more perfect Union, establish Justice, insure domestic Tranquility, provide for the common defence, promote the general Welfare, and secure the Blessings of Liberty to ourselves and our Posterity, do ordain and establish this Constitution.' },
      { sectionPath: 'Article I > Legislative branch', text: 'All legislative Powers herein granted shall be vested in a Congress of the United States, which shall consist of a Senate and House of Representatives.' },
      { sectionPath: 'Ratification', text: 'The Constitution became operative on June 21, 1788, when New Hampshire became the ninth state to ratify it.' },
    ],
  },
  {
    title: 'Federalist Papers',
    sections: [
      { sectionPath: 'Overview', text: 'The Federalist Papers are 85 essays written by Alexander Hamilton, James Madison, and John Jay under the pseudonym "Publius" to promote ratification of the Constitution.' },
      { sectionPath: 'Federalist No. 10', text: 'Madison argues that a large republic is the best guard against the dangers of faction.' },
    ],
  },
  { title: 'Bill of Rights (United States)', sections: [{ sectionPath: 'Overview', text: 'The first ten amendments to the Constitution, ratified on December 15, 1791.' }] },
  { title: 'Articles of Confederation', sections: [{ sectionPath: 'Overview', text: 'The first constitution of the United States, in force from 1781 until 1789.' }] },
];

let chunkId = 1000;
const mockChunks = mockArticles.flatMap((a, ai) =>
  a.sections.map((s) => ({ chunk_id: chunkId++, article_id: ai + 1, article_title: a.title, section_path: s.sectionPath, stratum: 0, text: s.text, rrf_score: 0.03 }))
);

const now = Date.now();
const mock = {
  profile: {
    tier: 'Tier2_Standard',
    totalRamGb: 16,
    cpuCores: 10,
    accelerator: 'Metal',
    chipName: 'Apple M5',
    generatorModel: 'Qwen3.5 9B',
    quantization: 'Q4_K_M',
    contextWindow: 32768,
    gpuLayers: 999,
    rerankerEngine: 'MiniLM-L6 cross-encoder',
  } as HardwareProfile,
  articles: mockArticles,
  notebooks: new Map<string, NotebookRecord>([
    ['default_notebook', { id: 'default_notebook', title: 'Founding of the United States', content: '# Founding of the United States\n\nThe Constitution became operative in 1788 [1].\n\n## Open questions\n\n- Why did the Articles of Confederation fail?\n- How did the Federalist Papers shape ratification?', created_at: now - 864e5, updated_at: now }],
  ]),
  notes: new Map<string, ProjectNote>([
    ['note_1', { id: 'note_1', title: 'Ratification timeline', filename: 'Ratification timeline.md', content: '# Ratification timeline\n\n- 1787: Convention\n- 1788: Ninth state ratifies', updatedAt: new Date().toISOString(), folder: 'Drafts', notebookId: 'default_notebook' }],
  ]),
  pins: [
    { id: 'pin_1', title: 'Constitution of the United States', pinnedAt: '1', nb: 'default_notebook' },
    { id: 'pin_2', title: 'Federalist Papers', pinnedAt: '2', nb: 'default_notebook' },
  ] as Array<PinnedSource & { nb: string }>,
  threads: [] as ChatThread[],
  userSources: [] as Array<UserSource & { nb: string }>,
  libraries: [
    { id: 'vital-en-v1', title: 'Wikipedia Small', description: 'The 10,000 most essential English articles, in full', passages: 293101, isInstalled: true, isActive: true, isAvailable: true, canDelete: false, bytes: 1_023_547_904 },
    { id: 'medium-en-v1', title: 'Wikipedia Medium', description: 'The introduction to every English article, plus the 10,000 most essential in full', isInstalled: false, isActive: false, isAvailable: false, comingSoon: true, canDelete: false, bytes: 0 },
    { id: 'full-en-v1', title: 'Wikipedia Large', description: 'Every English article, in full', isInstalled: false, isActive: false, isAvailable: false, canDelete: false, bytes: 0 },
  ] as LibraryOption[],
  models: [
    { id: 'qwen3.5-4b', name: 'Qwen3.5 4B', family: 'Qwen', tier: 'lean', sizeGb: 2.74, minRamGb: 8, reasoning: 'toggle', bestFor: 'Fast everyday Q&A', isDownloaded: false },
    { id: 'qwen3.5-9b', name: 'Qwen3.5 9B', family: 'Qwen', tier: 'standard', sizeGb: 5.68, minRamGb: 16, reasoning: 'toggle', bestFor: 'Best all-rounder for 16 GB', isDownloaded: true, isActive: true, isRecommended: true },
    { id: 'gemma-4-12b', name: 'Gemma 4 12B', family: 'Gemma', tier: 'standard', sizeGb: 7.12, minRamGb: 16, reasoning: 'toggle', bestFor: 'Long-form writing & summaries', isDownloaded: false, isDownloading: true, downloadProgressPct: 42 },
    { id: 'deepseek-r1-0528-qwen3-8b', name: 'DeepSeek R1 0528 (Qwen3 8B)', family: 'DeepSeek', tier: 'standard', sizeGb: 5.03, minRamGb: 16, reasoning: 'always', bestFor: 'Step-by-step reasoning & math', isDownloaded: false },
    { id: 'qwen3.8-27b', name: 'Qwen3.8 27B', family: 'Qwen', tier: 'max', sizeGb: 16.56, minRamGb: 32, reasoning: 'toggle', bestFor: 'Strongest overall', isDownloaded: false },
  ].map((m) => ({ filename: '', downloadUrl: '', quantization: 'Q4_K_M', contextWindow: 32768, legacy: false, isActive: false, isRecommended: false, isDownloading: false, ...m })) as ModelOption[],
  search(query: string, topK: number): CitationEvidence[] {
    const words = query.toLowerCase().split(/\W+/).filter((w) => w.length > 3);
    const scored = mockChunks
      .map((c) => ({ c, s: words.filter((w) => (c.text + c.article_title).toLowerCase().includes(w)).length }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s);
    return (scored.length ? scored.map((x) => x.c) : mockChunks).slice(0, topK).map(toEvidence);
  },
  answer(passages: CitationEvidence[] | null): string {
    if (!passages) return 'This is a model-only answer (browser preview). In the desktop app, your local model writes this.';
    if (!passages.length) return "Nothing in your library matched that. From general knowledge: (browser preview).";
    return `The Constitution became operative on **June 21, 1788**, when New Hampshire became the ninth state to ratify it [1]. Its ratification was promoted by the *Federalist Papers*, 75 essays by Hamilton, Madison, and Jay [2].\n\n- Ninth state: New Hampshire [1]\n- Authors wrote as "Publius", a name chosen by Madison [2]`;
  },
};
