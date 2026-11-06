// Type definitions for Local Wikipedia Research Studio

export type HardwareProfileTier = 'Tier1_Lean' | 'Tier2_Standard' | 'Tier3_MaxReasoning';

export interface HardwareProfile {
  tier: HardwareProfileTier;
  availableRamGb: number;
  totalRamGb: number;
  accelerator: 'Metal' | 'DirectML' | 'CUDA' | 'Vulkan' | 'CPU';
  generatorModel: string;
  quantization: string;
  contextWindow: number;
  rerankerEngine: string;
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
  updatedAt: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  sources?: CitationEvidence[];
  isStreaming?: boolean;
}

export interface NotebookState {
  id: string;
  title: string;
  canvasMarkdown: string;
  pinnedArticles: PinnedSource[];
  projectNotes: ProjectNote[];
  globalWikiEnabled: boolean;
}
