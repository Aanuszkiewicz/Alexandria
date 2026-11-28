import { invoke, isTauri, Channel } from '@tauri-apps/api/core';
import {
  HardwareProfile,
  PinnedSource,
  CitationEvidence,
  ModelOption,
  RunnerInfo,
  EngineStatus,
  ProjectNote,
  NotebookSummary,
  ChatThread,
  FullArticleRecord,
  SearchModelsStatus,
  LibraryStatus,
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
}

export interface StreamResult {
  answer: string;
  reasoning: string;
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
});

const fromEvidence = (p: CitationEvidence): GroundedChunkResult => ({
  chunk_id: parseInt(p.chunkId.replace('chunk_', ''), 10) || 0,
  article_id: p.articleId,
  article_title: p.articleTitle,
  section_path: p.sectionPath,
  stratum: p.stratum,
  text: p.text,
  rrf_score: p.score,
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

export const api = {
  isNative: isTauri(),

  // ------------------------------------------------------------------ hardware & engine
  async getHardwareProfile(): Promise<HardwareProfile> {
    if (!isTauri()) return mock.profile;
    return safe(async () => {
      const r = await invoke<any>('get_hardware_profile');
      return {
        tier: r.tier,
        availableRamGb: r.available_ram_gb,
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
    if (!isTauri()) return { state: 'ready', modelId: 'qwen3.5-9b', modelName: 'Qwen3.5 9B', runner: 'Built-in', reasoning: 'toggle' };
    return safe(async () => toEngine(await invoke('get_engine_status')), { state: 'idle' }, 'get_engine_status');
  },

  async listModels(): Promise<ModelOption[]> {
    if (!isTauri()) return mock.models;
    return safe(async () => (await invoke<any[]>('list_available_models')).map(toModel), [], 'list_available_models');
  },

  async downloadModel(modelId: string): Promise<void> {
    if (!isTauri()) return;
    await invoke('download_model', { modelId });
  },

  async cancelModelDownload(modelId: string): Promise<void> {
    if (!isTauri()) return;
    await invoke('cancel_model_download', { modelId });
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
  async searchCorpus(query: string, topK = 5, pinnedTitles: string[] = [], restrictToPinned = false): Promise<CitationEvidence[]> {
    if (!isTauri()) return mock.search(query, topK);
    return safe(async () => {
      const results = await invoke<GroundedChunkResult[]>('search_corpus', {
        request: { query, top_k: topK, pinned_articles: pinnedTitles, restrict_to_pinned: restrictToPinned },
      });
      return results.map(toEvidence);
    }, [], 'search_corpus');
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

  async getLibraryStatus(): Promise<LibraryStatus> {
    const none: LibraryStatus = { installed: !isTauri(), passages: 0, availableTitle: '', availableBytes: 0, availableDownloadable: false, availableBundled: false, stage: 'idle', bytesDone: 0, bytesTotal: 0 };
    if (!isTauri()) return none;
    return safe(async (): Promise<LibraryStatus> => {
      const r = await invoke<any>('get_library_status');
      const i = r.info;
      return {
        installed: r.installed,
        info: i ? { id: i.id, title: i.title, description: i.description, articleCount: i.article_count, passageCount: i.passage_count, source: i.source, sourceRetrieved: i.source_retrieved, license: i.license } : undefined,
        passages: r.passages,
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

  async installLibrary(): Promise<void> {
    if (!isTauri()) return;
    await invoke('install_library');
  },

  async cancelLibraryInstall(): Promise<void> {
    if (!isTauri()) return;
    await invoke('cancel_library_install');
  },

  /** Save a note as Markdown in ~/Downloads (with a Sources list for its citations); returns the path. */
  async exportMarkdown(title: string, content: string, sources: { index: number; articleTitle: string; sectionPath: string }[]): Promise<string> {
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
      sources: sources.map((s) => ({ index: s.index, article_title: s.articleTitle, section_path: s.sectionPath })),
    });
  },

  /** Opens Wikipedia / Creative Commons pages in the browser (others are refused). */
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
      query: string;
      history: Array<{ role: string; content: string }>;
      passages: CitationEvidence[] | null;
      attachment?: { title: string; content: string };
      think?: boolean;
    },
    handlers: StreamHandlers
  ): Promise<StreamResult> {
    let answer = '';
    let reasoning = '';
    let error: string | undefined;

    if (!isTauri()) {
      const text = mock.answer(req.passages);
      for (const part of text.split(/(\s+)/)) {
        answer += part;
        handlers.onToken(part);
        await new Promise((r) => setTimeout(r, 12));
      }
      return { answer, reasoning };
    }

    const channel = new Channel<string>();
    channel.onmessage = (raw: string) => {
      let ev: { t: string; v: string };
      try {
        ev = JSON.parse(raw);
      } catch {
        ev = { t: 'token', v: raw };
      }
      if (ev.t === 'token') {
        answer += ev.v;
        handlers.onToken(ev.v);
      } else if (ev.t === 'reasoning') {
        reasoning += ev.v;
        handlers.onReasoning?.(ev.v);
      } else if (ev.t === 'error') {
        error = ev.v;
      }
    };

    try {
      await invoke('stream_chat', {
        request: {
          query: req.query,
          history: req.history,
          passages: req.passages ? req.passages.map(fromEvidence) : null,
          referenced_note: req.attachment ?? null,
          think: !!req.think,
        },
        onEvent: channel,
      });
    } catch (err) {
      error = String(err);
    }
    return { answer, reasoning, error };
  },

  async cancelGeneration(): Promise<void> {
    if (!isTauri()) return;
    await invoke('cancel_generation').catch(() => {});
  },

  // ------------------------------------------------------------------ notebooks
  async listNotebooks(): Promise<NotebookSummary[]> {
    if (!isTauri()) return [...mock.notebooks.values()].map((n) => ({ id: n.id, title: n.title, content: n.content, createdAt: n.created_at, updatedAt: n.updated_at }));
    return safe(async () => (await invoke<NotebookRecord[]>('list_notebooks')).map((r) => ({
      id: r.id, title: r.title, content: r.content, createdAt: r.created_at, updatedAt: r.updated_at,
    })), [], 'list_notebooks');
  },

  async loadNotebook(id: string): Promise<NotebookRecord | null> {
    if (!isTauri()) return mock.notebooks.get(id) ?? null;
    return safe(() => invoke<NotebookRecord | null>('load_notebook_state', { id }), null, 'load_notebook_state');
  },

  async saveNotebook(record: NotebookRecord): Promise<void> {
    if (!isTauri()) { mock.notebooks.set(record.id, { ...mock.notebooks.get(record.id), ...record }); return; }
    await safe(() => invoke('save_notebook_state', { record }), undefined, 'save_notebook_state');
  },

  async deleteNotebook(id: string): Promise<void> {
    if (!isTauri()) { mock.notebooks.delete(id); return; }
    await safe(() => invoke('delete_notebook', { id }), undefined, 'delete_notebook');
  },

  // ------------------------------------------------------------------ notes
  async listNotes(notebookId: string): Promise<ProjectNote[]> {
    if (!isTauri()) return [...mock.notes.values()].filter((n) => n.notebookId === notebookId);
    return safe(async () => (await invoke<any[]>('list_project_notes', { notebookId })).map(toNote), [], 'list_project_notes');
  },

  async saveNote(note: ProjectNote): Promise<void> {
    if (!isTauri()) { mock.notes.set(note.id, note); return; }
    await safe(() => invoke('save_project_note', {
      note: {
        id: note.id,
        title: note.title,
        filename: note.filename,
        content: note.content || '',
        updated_at: note.updatedAt,
        folder: note.folder || null,
        notebook_id: note.notebookId || null,
      },
    }), undefined, 'save_project_note');
  },

  async getNote(id: string): Promise<ProjectNote | null> {
    if (!isTauri()) return mock.notes.get(id) ?? null;
    return safe(async () => {
      const r = await invoke<any | null>('get_project_note', { id });
      return r ? toNote(r) : null;
    }, null, 'get_project_note');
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
    return safe(async () => (await invoke<any[]>('list_chat_threads', { notebookId })).map((r) => {
      let messages = [];
      try { messages = JSON.parse(r.messages_json); } catch { messages = []; }
      return { id: r.id, notebookId: r.notebook_id, title: r.title, messages, createdAt: r.created_at, updatedAt: r.updated_at };
    }), [], 'list_chat_threads');
  },

  async saveThread(thread: ChatThread): Promise<void> {
    if (!isTauri()) {
      mock.threads = [thread, ...mock.threads.filter((t) => t.id !== thread.id)];
      return;
    }
    await safe(() => invoke('save_chat_thread', {
      thread: {
        id: thread.id,
        notebook_id: thread.notebookId,
        title: thread.title,
        messages_json: JSON.stringify(thread.messages),
        created_at: thread.createdAt,
        updated_at: thread.updatedAt,
      },
    }), undefined, 'save_chat_thread');
  },

  async deleteThread(id: string): Promise<void> {
    if (!isTauri()) { mock.threads = mock.threads.filter((t) => t.id !== id); return; }
    await safe(() => invoke('delete_chat_thread', { id }), undefined, 'delete_chat_thread');
  },

  // ------------------------------------------------------------------ settings (key/value)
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
    availableRamGb: 9.4,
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
  models: [
    { id: 'qwen3.5-4b', name: 'Qwen3.5 4B', family: 'Qwen', tier: 'lean', sizeGb: 2.74, minRamGb: 8, reasoning: 'toggle', bestFor: 'Fast everyday Q&A', isDownloaded: false },
    { id: 'qwen3.5-9b', name: 'Qwen3.5 9B', family: 'Qwen', tier: 'standard', sizeGb: 5.68, minRamGb: 12, reasoning: 'toggle', bestFor: 'Best all-rounder for 16 GB', isDownloaded: true, isActive: true, isRecommended: true },
    { id: 'gemma-4-12b', name: 'Gemma 4 12B', family: 'Gemma', tier: 'standard', sizeGb: 7.12, minRamGb: 16, reasoning: 'toggle', bestFor: 'Long-form writing & summaries', isDownloaded: false, isDownloading: true, downloadProgressPct: 42 },
    { id: 'deepseek-r1-0528-qwen3-8b', name: 'DeepSeek R1 0528 (Qwen3 8B)', family: 'DeepSeek', tier: 'standard', sizeGb: 5.03, minRamGb: 12, reasoning: 'always', bestFor: 'Step-by-step reasoning & math', isDownloaded: false },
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
    return `The Constitution became operative on **June 21, 1788**, when New Hampshire became the ninth state to ratify it [1]. Its ratification was promoted by the *Federalist Papers*, 85 essays by Hamilton, Madison, and Jay [2].\n\n- Ninth state: New Hampshire [1]\n- Authors wrote as "Publius" [2]`;
  },
};
