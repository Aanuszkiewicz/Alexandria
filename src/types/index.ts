// Type definitions for Alexandria (Own your intelligence)

export type HardwareProfileTier = 'Tier1_Lean' | 'Tier2_Standard' | 'Tier3_MaxReasoning';

export interface HardwareProfile {
  tier: HardwareProfileTier;
  availableRamGb: number;
  totalRamGb: number;
  cpuCores: number;
  accelerator: 'Metal' | 'DirectML' | 'CUDA' | 'Vulkan' | 'CPU' | string;
  chipName: string;
  generatorModel: string;
  quantization: string;
  contextWindow: number;
  gpuLayers: number;
  rerankerEngine: string;
}

export interface ModelBenchmarks {
  mmlu: number;
  gsm8k: number;
  math: number;
  humaneval: number;
  gpqa: number;
  tokensPerSec: number;
  strengths: string;
}

export interface ModelTierOption {
  id: string;
  tier: HardwareProfileTier;
  tierName: string;
  name: string;
  architecture: string;
  filename: string;
  downloadUrl: string;
  sizeGb: number;
  quantization: string;
  contextWindow: number;
  gpuLayers: number;
  description: string;
  recommendedRam: string;
  isDownloaded: boolean;
  isActive: boolean;
  downloadProgressPct?: number;
  isDownloading?: boolean;
  benchmarks?: ModelBenchmarks;
}

export interface DownloadStatus {
  modelId: string;
  bytesDownloaded: number;
  totalBytes: number;
  progressPct: number;
  speedMbS: number;
  isDownloading: boolean;
  isComplete: boolean;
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
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  sources?: CitationEvidence[];
  isStreaming?: boolean;
  referencedNoteTitle?: string;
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
}

export interface NotebookState {
  id: string;
  title: string;
  canvasMarkdown: string;
  pinnedArticles: PinnedSource[];
  projectNotes: ProjectNote[];
  globalWikiEnabled: boolean;
}
