// Type definitions for Alexandria

export type HardwareProfileTier = 'Tier1_Lean' | 'Tier2_Standard' | 'Tier3_MaxReasoning';

export interface HardwareProfile {
  tier: HardwareProfileTier;
  totalRamGb: number;
  cpuCores: number;
  accelerator: string;
  chipName: string;
  /** Recommended model name for this machine. */
  generatorModel: string;
  quantization: string;
  contextWindow: number;
  gpuLayers: number;
  rerankerEngine: string;
}

export type ReasoningMode = 'none' | 'toggle' | 'always';

export interface ModelOption {
  id: string;
  name: string;
  family: string;
  tier: 'lean' | 'standard' | 'max';
  filename: string;
  downloadUrl: string;
  sizeGb: number;
  quantization: string;
  contextWindow: number;
  minRamGb: number;
  reasoning: ReasoningMode;
  bestFor: string;
  legacy: boolean;
  isDownloaded: boolean;
  isActive: boolean;
  isRecommended: boolean;
  isDownloading: boolean;
  downloadProgressPct?: number;
  downloadError?: string;
}

export interface SearchModelsStatus {
  embedderInstalled: boolean;
  rerankerInstalled: boolean;
  /** The library was built with the installed embedder, so search by meaning is on. */
  semanticSearchActive: boolean;
  totalBytes: number;
  isInstalling: boolean;
  progressPct: number;
  error?: string;
}

export interface LibraryInfo {
  id: string;
  title: string;
  description: string;
  articleCount: number;
  passageCount: number;
  source: string;
  sourceRetrieved: string;
  license: string;
}

/** A library the user can use or install. One is in use at a time. */
export interface LibraryOption {
  id: string;
  title: string;
  description: string;
  passages?: number;
  isInstalled: boolean;
  isActive: boolean;
  isAvailable: boolean;
  /** Not available yet, but being worked on. */
  comingSoon?: boolean;
  canDelete: boolean;
  bytes: number;
  /** Why an installed library can't be used, if it can't. */
  problem?: string;
}

/** A document the user added to a notebook; searched together with the library. */
export interface UserSource {
  id: string;
  title: string;
  kind: 'pdf' | 'text';
  passages: number;
  /** Passages covered by search by meaning so far (keyword search covers all at once). */
  embedded: number;
}

export interface LibraryStatus {
  installed: boolean;
  info?: LibraryInfo;
  /** Title of the library in use. */
  title?: string;
  options: LibraryOption[];
  /** Which library `stage` is about. */
  installingId?: string;
  passages: number;
  /** Id of the library offered first. */
  availableId?: string;
  availableTitle: string;
  availableBytes: number;
  /** Installable: shipped inside the app, or a download location is configured. */
  availableDownloadable: boolean;
  /** Shipped inside the app, so installing it needs no download. */
  availableBundled: boolean;
  freeDiskBytes?: number;
  /** Set when a library is present but can't be opened. */
  damaged?: string;
  /** idle | downloading | verifying | unpacking | done | error */
  stage: string;
  bytesDone: number;
  bytesTotal: number;
  error?: string;
}

export interface ArticleAttribution {
  revisionId: number;
  sourceUrl: string;
  historyUrl: string;
}

export type EngineState = 'idle' | 'loading' | 'ready' | 'external' | 'no_model' | 'error';

export interface EngineStatus {
  state: EngineState;
  modelId?: string;
  modelName?: string;
  runner?: string;
  port?: number;
  contextWindow?: number;
  reasoning?: ReasoningMode;
  error?: string;
}

export interface RunnerInfo {
  name: string;
  port: number;
  isOnline: boolean;
  latencyMs?: number;
  activeModel?: string;
}

export interface CitationEvidence {
  index: number;
  chunkId: string;
  articleId: number;
  articleTitle: string;
  sectionPath: string;
  text: string;
  score: number;
  stratum: 0 | 1;
  /** Set for passages from the user's own sources. */
  sourceId?: string;
}

export interface PinnedSource {
  id: string;
  title: string;
  pinnedAt: string;
}

export interface ProjectNote {
  id: string;
  title: string;
  filename: string;
  content?: string;
  updatedAt: string;
  folder?: string;
  notebookId?: string;
}

/** Something attached to the next chat message as context (a note or a library article). */
export interface ChatAttachment {
  id: string;
  kind: 'note' | 'article';
  title: string;
  content: string;
}

/** How an answer's prompt filled the model's context window, in tokens, and what didn't fit. */
export interface ContextUse {
  window: number;
  /** Kept free for the answer. */
  reserved: number;
  /** Estimates, made before the model read the prompt. */
  instructions: number;
  sources: number;
  attachments: number;
  history: number;
  question: number;
  messagesLeftOut: number;
  historyShortened: boolean;
  attachmentShortened: boolean;
  /** Counted by the model, once the answer is finished. */
  counted?: { prompt: number; answer: number };
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  /** Model's chain-of-thought, if it produced one. */
  reasoning?: string;
  /** Sources retrieved for this answer (indices are notebook-wide). */
  sources?: CitationEvidence[];
  /** 'grounded' = answered from library sources, 'direct' = model only. */
  mode?: 'grounded' | 'direct';
  /** Grounded mode, but nothing in the library matched. */
  noMatches?: boolean;
  error?: string;
  /** Titles of attachments sent with a user message. */
  attachments?: string[];
  /** Those attachments, kept so the question can be asked again. */
  attached?: ChatAttachment[];
  /** Legacy single-attachment field from older saved threads. */
  referencedNoteTitle?: string;
  isStreaming?: boolean;
  /** What an answer without text yet is waiting for. */
  status?: 'queued' | 'loading' | 'writing';
  /** The answer was cut short (app closed, engine failed). */
  interrupted?: boolean;
  /** Model that wrote this answer. */
  model?: string;
  context?: ContextUse;
  /** The note made from this answer. `requested` = the question asked for one. */
  note?: { id: string; title: string; savedAt: string; requested?: boolean };
  /** The question asked for a note. */
  asNote?: boolean;
  /** The second pass over this answer against its sources. */
  check?: AnswerCheck;
}

export interface CheckedSentence {
  /** As it stands in the answer now, citations included. */
  text: string;
  verdict: 'pending' | 'checking' | 'fixing' | 'ok' | 'fixed' | 'uncertain';
  /** What a corrected sentence said before. */
  original?: string;
}

export interface AnswerCheck {
  /** 'off' and 'unsupported' (by the model in use) never started. */
  state: 'running' | 'done' | 'stopped' | 'failed' | 'off' | 'unsupported';
  /** The sentences that cite a source, in order. */
  sentences: CheckedSentence[];
  /** Statements that cite nothing, and table rows. */
  uncited: number;
  /** The sentence being corrected on screen right now. Never saved. */
  swapping?: number;
}

export interface ChatSummary {
  id: string;
  notebookId: string;
  title: string;
  updatedAt: number;
}

export interface ChatThread {
  id: string;
  notebookId: string;
  title: string;
  messages: ChatMessage[];
  createdAt: number;
  updatedAt: number;
}

export interface NotebookSummary {
  id: string;
  title: string;
  content: string;
  createdAt: number;
  updatedAt: number;
}

export interface FullArticleSection {
  sectionPath: string;
  text: string;
}

export interface FullArticleRecord {
  title: string;
  sections: FullArticleSection[];
  fullText: string;
  found: boolean;
  attribution?: ArticleAttribution;
}

export type SourceScope = 'all' | 'pinned';

/** A newer app version on GitHub. */
export interface AppUpdate {
  version: string;
  url: string;
}
