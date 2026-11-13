import { invoke, isTauri } from '@tauri-apps/api/core';
import { 
  HardwareProfile, 
  PinnedSource, 
  CitationEvidence,
  ModelTierOption,
  RunnerInfo
} from '../types';

export interface GroundedChunkResult {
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

export interface PinnedSourceRecord {
  id: string;
  title: string;
  pinned_at: string;
}

const DEFAULT_PROFILE: HardwareProfile = {
  tier: 'Tier2_Standard',
  availableRamGb: 12.0,
  totalRamGb: 16.0,
  cpuCores: 10,
  accelerator: 'Metal',
  chipName: 'Apple M5',
  generatorModel: 'Qwen2.5-7B-Instruct',
  quantization: 'Q4_K_M',
  contextWindow: 8192,
  gpuLayers: 33,
  rerankerEngine: 'FlashRank CPU',
};

export const api = {
  async getHardwareProfile(): Promise<HardwareProfile> {
    if (!isTauri()) return DEFAULT_PROFILE;
    try {
      const res = await invoke<any>('get_hardware_profile');
      return {
        tier: res.tier,
        availableRamGb: res.available_ram_gb,
        totalRamGb: res.total_ram_gb,
        cpuCores: res.cpu_cores || 10,
        accelerator: res.accelerator,
        chipName: res.chip_name || 'Apple Silicon',
        generatorModel: res.generator_model,
        quantization: res.quantization,
        contextWindow: res.context_window,
        gpuLayers: res.gpu_layers || 33,
        rerankerEngine: res.reranker_engine,
      };
    } catch (err) {
      console.warn('Failed to get hardware profile via IPC, falling back to default:', err);
      return DEFAULT_PROFILE;
    }
  },

  async listAvailableModels(): Promise<ModelTierOption[]> {
    if (!isTauri()) {
      return [
        {
          id: 'deepseek-r1-7b',
          tier: 'Tier2_Standard',
          tierName: 'Tier 2: Standard (12-24GB)',
          name: 'DeepSeek-R1-Distill-Qwen-7B',
          architecture: 'DeepSeek R1',
          filename: 'DeepSeek-R1-Distill-Qwen-7B-Q4_K_M.gguf',
          downloadUrl: 'https://huggingface.co/unsloth/DeepSeek-R1-Distill-Qwen-7B-GGUF/resolve/main/DeepSeek-R1-Distill-Qwen-7B-Q4_K_M.gguf',
          sizeGb: 4.68,
          quantization: 'Q4_K_M',
          contextWindow: 8192,
          gpuLayers: 33,
          description: 'Elite chain-of-thought mathematical and academic synthesis.',
          recommendedRam: '12 – 18 GB',
          isDownloaded: false,
          isActive: false,
          benchmarks: {
            mmlu: 77.4,
            gsm8k: 92.8,
            math: 82.3,
            humaneval: 78.0,
            gpqa: 49.1,
            tokensPerSec: 38.0,
            strengths: 'Elite chain-of-thought mathematical and academic synthesis. Rivals 70B non-reasoning models in STEM tasks.',
          },
        },
        {
          id: 'qwen-2.5-7b',
          tier: 'Tier2_Standard',
          tierName: 'Tier 2: Standard (Baseline)',
          name: 'Qwen2.5-7B-Instruct',
          architecture: 'Qwen 2.5',
          filename: 'Qwen2.5-7B-Instruct-Q4_K_M.gguf',
          downloadUrl: 'https://huggingface.co/Qwen/Qwen2.5-7B-Instruct-GGUF/resolve/main/qwen2.5-7b-instruct-q4_k_m.gguf',
          sizeGb: 4.68,
          quantization: 'Q4_K_M',
          contextWindow: 8192,
          gpuLayers: 33,
          description: 'Optimal balance of deep reasoning, precise citation grounding, and speed on 16GB Apple Silicon.',
          recommendedRam: '10 – 18 GB',
          isDownloaded: true,
          isActive: true,
          benchmarks: {
            mmlu: 76.2,
            gsm8k: 85.5,
            math: 72.8,
            humaneval: 81.7,
            gpqa: 44.5,
            tokensPerSec: 38.0,
            strengths: 'Alexandria default: exceptional citation attribution, low hallucination, and high code quality.',
          },
        },
        {
          id: 'llama-3.2-3b',
          tier: 'Tier1_Lean',
          tierName: 'Tier 1: Lean',
          name: 'Llama-3.2-3B-Instruct',
          architecture: 'Llama 3.2',
          filename: 'Llama-3.2-3B-Instruct-Q4_K_M.gguf',
          downloadUrl: 'https://huggingface.co/bartowski/Llama-3.2-3B-Instruct-GGUF/resolve/main/Llama-3.2-3B-Instruct-Q4_K_M.gguf',
          sizeGb: 2.2,
          quantization: 'Q4_K_M',
          contextWindow: 4096,
          gpuLayers: 28,
          description: 'Ultra-low memory footprint for machines with < 10 GB available RAM. Fast latency.',
          recommendedRam: '< 10 GB',
          isDownloaded: false,
          isActive: false,
          benchmarks: {
            mmlu: 63.4,
            gsm8k: 77.0,
            math: 48.0,
            humaneval: 61.0,
            gpqa: 32.5,
            tokensPerSec: 56.0,
            strengths: 'Meta edge model with low latency, natural conversational cadence, and rapid question answering.',
          },
        },
        {
          id: 'qwen-2.5-14b',
          tier: 'Tier3_MaxReasoning',
          tierName: 'Tier 3: Max Reasoning',
          name: 'Qwen2.5-14B-Instruct',
          architecture: 'Qwen 2.5',
          filename: 'Qwen2.5-14B-Instruct-Q4_K_M.gguf',
          downloadUrl: 'https://huggingface.co/Qwen/Qwen2.5-14B-Instruct-GGUF/resolve/main/qwen2.5-14b-instruct-q4_k_m.gguf',
          sizeGb: 8.5,
          quantization: 'Q4_K_M',
          contextWindow: 8192,
          gpuLayers: 49,
          description: 'Maximum reasoning capability for high-memory workstations (> 18 GB RAM or 16GB+ VRAM).',
          recommendedRam: '> 18 GB',
          isDownloaded: false,
          isActive: false,
          benchmarks: {
            mmlu: 81.2,
            gsm8k: 89.7,
            math: 80.2,
            humaneval: 84.8,
            gpqa: 53.8,
            tokensPerSec: 22.0,
            strengths: 'Heavyweight reasoning model with 16k context retention, top-tier coding ability, and master-level technical depth.',
          },
        },
      ];
    }

    try {
      const res = await invoke<any[]>('list_available_models');
      return res.map((m) => ({
        id: m.id,
        tier: m.tier,
        tierName: m.tier_name,
        name: m.name,
        architecture: m.architecture || 'Open Architecture',
        filename: m.filename,
        downloadUrl: m.download_url || '',
        sizeGb: m.size_gb,
        quantization: m.quantization,
        contextWindow: m.context_window,
        gpuLayers: m.gpu_layers,
        description: m.description,
        recommendedRam: m.recommended_ram,
        isDownloaded: m.is_downloaded,
        isActive: m.is_active,
        downloadProgressPct: m.download_progress_pct,
        isDownloading: m.is_downloading,
        benchmarks: m.benchmarks
          ? {
              mmlu: m.benchmarks.mmlu,
              gsm8k: m.benchmarks.gsm8k,
              math: m.benchmarks.math,
              humaneval: m.benchmarks.humaneval,
              gpqa: m.benchmarks.gpqa,
              tokensPerSec: m.benchmarks.tokens_per_sec,
              strengths: m.benchmarks.strengths,
            }
          : undefined,
      }));
    } catch (err) {
      console.warn('Failed to list models via IPC:', err);
      return [];
    }
  },

  async downloadModel(modelId: string): Promise<void> {
    if (!isTauri()) return;
    await invoke('download_model', { modelId });
  },

  async getModelDownloadProgress(): Promise<Record<string, any>> {
    if (!isTauri()) return {};
    try {
      return await invoke<Record<string, any>>('get_model_download_progress');
    } catch {
      return {};
    }
  },

  async cancelModelDownload(modelId: string): Promise<void> {
    if (!isTauri()) return;
    await invoke('cancel_model_download', { modelId });
  },

  async deleteModel(modelId: string): Promise<void> {
    if (!isTauri()) return;
    await invoke('delete_model', { modelId });
  },

  async checkInferenceRunners(): Promise<RunnerInfo[]> {
    if (!isTauri()) {
      return [
        { name: 'llama-server (Native Metal)', port: 8080, isOnline: true, latencyMs: 1, activeModel: 'Qwen2.5-7B-Instruct (Metal)' },
        { name: 'Ollama', port: 11434, isOnline: false },
        { name: 'LM Studio', port: 1234, isOnline: false },
      ];
    }
    try {
      const res = await invoke<any[]>('check_inference_runners');
      return res.map((r) => ({
        name: r.name,
        port: r.port,
        isOnline: r.is_online,
        latencyMs: r.latency_ms,
        activeModel: r.active_model,
      }));
    } catch (err) {
      console.warn('Failed to check inference runners:', err);
      return [];
    }
  },

  async switchActiveModel(modelId: string): Promise<string> {
    if (!isTauri()) return `Active model switched to ${modelId}`;
    return await invoke<string>('switch_active_model', { modelId });
  },

  async searchCorpus(query: string, topK: number = 5, pinnedArticles: string[] = []): Promise<CitationEvidence[]> {
    if (!isTauri()) {
      return [
        {
          index: 1,
          chunkId: 'chunk_8849201',
          articleId: 28491,
          articleTitle: 'Fast ion conductor',
          sectionPath: 'Applications > Solid electrolytes',
          text: 'Solid ion conductors allow the rapid migration of ions through a rigid crystal lattice. In solid-state battery applications, these materials substitute flammable liquid organic electrolytes to enhance electrochemical stability and energy density.',
          score: 0.0321,
          stratum: 0,
        },
        {
          index: 2,
          chunkId: 'chunk_4920194',
          articleId: 19482,
          articleTitle: 'Solid-state battery',
          sectionPath: 'Failure mechanisms > Dendrite growth',
          text: 'Dendrite penetration across ceramic separators remains the principal failure mechanism during high-rate charging. Localized current constriction at grain boundaries induces non-uniform lithium dissolution and short-circuits.',
          score: 0.0298,
          stratum: 0,
        },
      ];
    }

    try {
      const results = await invoke<GroundedChunkResult[]>('search_corpus', {
        request: {
          query,
          top_k: topK,
          pinned_articles: pinnedArticles,
        },
      });

      return results.map((r, i) => ({
        index: i + 1,
        chunkId: `chunk_${r.chunk_id}`,
        articleId: r.article_id,
        articleTitle: r.article_title,
        sectionPath: r.section_path,
        text: r.text,
        score: r.rrf_score,
        stratum: (r.stratum === 0 ? 0 : 1) as 0 | 1,
      }));
    } catch (err) {
      console.error('search_corpus IPC error:', err);
      return [];
    }
  },

  async directChat(
    query: string,
    history: Array<{ role: string; content: string }> = [],
    port: number = 8080,
    referencedNote?: { title: string; content: string }
  ): Promise<string> {
    if (!isTauri()) {
      if (referencedNote) {
        return `Referenced Note analysis ("${referencedNote.title}"): I evaluated your note against your prompt "${query}". The note contains ${referencedNote.content.split(/\s+/).length} words.`;
      }
      const clean = query.trim().toLowerCase();
      if (clean.includes('hello') || clean.includes('hi') || clean.includes('hey')) {
        return "Hello! I am Alexandria, your privacy-first local AI assistant. How can I help you today?";
      }
      if (clean.includes('1+1') || clean.includes('1 + 1')) {
        return "1 + 1 = 2.";
      }
      return `Direct response: I received your inquiry "${query}". In Direct LLM Mode, Alexandria invokes the local neural model directly without corpus retrieval or synthesis constraints.`;
    }

    try {
      return await invoke<string>('direct_chat', {
        request: {
          query,
          history,
          port,
          referenced_note: referencedNote,
        },
      });
    } catch (err) {
      console.warn('direct_chat IPC failed:', err);
      return `Direct response: ${err}`;
    }
  },

  async synthesizeAnswer(
    query: string,
    passages: CitationEvidence[],
    port: number = 8080,
    referencedNote?: { title: string; content: string }
  ): Promise<string> {
    if (!isTauri()) {
      if (referencedNote) {
        return `Grounded note synthesis for "${referencedNote.title}": Drawing from your note and local corpus, solid electrolyte interfaces significantly reduce lithium dendrite propagation [1].`;
      }
      return `According to verified local sources, dendrite penetration across ceramic separators is the principal degradation mode [2]. Solid ion conductors provide high ionic transference numbers which significantly suppresses electrodeposition instability [1].`;
    }

    try {
      const groundedPassages: GroundedChunkResult[] = passages.map((p) => ({
        chunk_id: parseInt(p.chunkId.replace('chunk_', ''), 10) || 1,
        article_id: p.articleId,
        article_title: p.articleTitle,
        section_path: p.sectionPath,
        stratum: p.stratum,
        text: p.text,
        rrf_score: p.score,
      }));

      return await invoke<string>('synthesize_answer', {
        request: {
          query,
          passages: groundedPassages,
          port,
          referenced_note: referencedNote,
        },
      });
    } catch (err) {
      console.warn('synthesize_answer IPC failed, using grounded fallback summary:', err);
      if (passages.length > 0) {
        return `Based on local corpus evidence: ${passages[0].articleTitle} indicates that ${passages[0].text.slice(0, 150)}... [1].`;
      }
      return 'No grounded passages available to synthesize an answer.';
    }
  },

  async loadNotebookState(id: string = 'default_notebook'): Promise<NotebookRecord | null> {
    if (!isTauri()) return null;
    try {
      return await invoke<NotebookRecord | null>('load_notebook_state', { id });
    } catch (err) {
      console.error('load_notebook_state IPC error:', err);
      return null;
    }
  },

  async saveNotebookState(record: NotebookRecord): Promise<void> {
    if (!isTauri()) return;
    try {
      await invoke('save_notebook_state', { record });
    } catch (err) {
      console.error('save_notebook_state IPC error:', err);
    }
  },

  async getPinnedSources(): Promise<PinnedSource[]> {
    if (!isTauri()) {
      return [
        { id: '1', title: 'Solid-state battery', pinnedAt: '2026-11-06' },
        { id: '2', title: 'Fast ion conductor', pinnedAt: '2026-11-06' },
        { id: '3', title: 'Lithium dendrite', pinnedAt: '2026-11-06' },
      ];
    }
    try {
      const records = await invoke<PinnedSourceRecord[]>('get_pinned_sources');
      return records.map((r) => ({
        id: r.id,
        title: r.title,
        pinnedAt: r.pinned_at,
      }));
    } catch (err) {
      console.error('get_pinned_sources IPC error:', err);
      return [];
    }
  },

  async addPinnedSource(title: string): Promise<PinnedSource | null> {
    if (!isTauri()) {
      return { id: Date.now().toString(), title, pinnedAt: new Date().toISOString() };
    }
    try {
      const record = await invoke<PinnedSourceRecord>('add_pinned_source', { title });
      return {
        id: record.id,
        title: record.title,
        pinnedAt: record.pinned_at,
      };
    } catch (err) {
      console.error('add_pinned_source IPC error:', err);
      return null;
    }
  },

  async removePinnedSource(id: string): Promise<void> {
    if (!isTauri()) return;
    try {
      await invoke('remove_pinned_source', { id });
    } catch (err) {
      console.error('remove_pinned_source IPC error:', err);
    }
  },

  async listProjectNotes(): Promise<import('../types').ProjectNote[]> {
    if (!isTauri()) {
      return [
        {
          id: 'note_dendrites',
          title: 'Dendrites',
          filename: 'Dendrites.md',
          content: `# Dendrite Formation Analysis\n\nLocalized current constriction at grain boundaries induces non-uniform lithium dissolution and short-circuits [2].\n\nMitigation relies on interfacial mechanical pressure and [[Fast ion conductor]] solid electrolytes.`,
          updatedAt: '2026-11-06',
          folder: 'Literature',
        },
        {
          id: 'note_ionic_calc',
          title: 'Ionic Calculations',
          filename: 'Ionic_calc.md',
          content: `# Ionic Transport Dynamics\n\nNernst-Einstein conductivity calculation:\n$$\\sigma = \\frac{n q^2 D}{k_B T}$$\n\nLithium transference number $t_{\\text{Li}^+} \\ge 0.85$ required for suppression of space-charge layer growth [1].`,
          updatedAt: '2026-11-06',
          folder: 'Calculations',
        }
      ];
    }
    try {
      const records = await invoke<any[]>('list_project_notes');
      return records.map((r) => ({
        id: r.id,
        title: r.title,
        filename: r.filename,
        content: r.content,
        updatedAt: r.updated_at,
        folder: r.folder || 'General',
      }));
    } catch (err) {
      console.error('list_project_notes IPC error:', err);
      return [];
    }
  },

  async saveProjectNote(note: import('../types').ProjectNote): Promise<void> {
    if (!isTauri()) return;
    try {
      await invoke('save_project_note', {
        note: {
          id: note.id,
          title: note.title,
          filename: note.filename,
          content: note.content || '',
          updated_at: note.updatedAt,
          folder: note.folder || 'General',
        }
      });
    } catch (err) {
      console.error('save_project_note IPC error:', err);
    }
  },

  async getProjectNote(id: string): Promise<import('../types').ProjectNote | null> {
    if (!isTauri()) return null;
    try {
      const record = await invoke<any | null>('get_project_note', { id });
      if (!record) return null;
      return {
        id: record.id,
        title: record.title,
        filename: record.filename,
        content: record.content,
        updatedAt: record.updated_at,
        folder: record.folder || 'General',
      };
    } catch (err) {
      console.error('get_project_note IPC error:', err);
      return null;
    }
  },

  async deleteProjectNote(id: string): Promise<void> {
    if (!isTauri()) return;
    try {
      await invoke('delete_project_note', { id });
    } catch (err) {
      console.error('delete_project_note IPC error:', err);
    }
  },

  async listNotebooks(): Promise<import('../types').NotebookSummary[]> {
    if (!isTauri()) {
      return [
        {
          id: 'default_notebook',
          title: 'Solid-State Battery Chemistry',
          content: '',
          createdAt: Date.now() - 86400000,
          updatedAt: Date.now(),
        },
        {
          id: 'quantum_computing',
          title: 'Quantum Topological Qubits',
          content: '# Quantum Error Correction\n\nSurface code fault tolerance and Majorana fermions.',
          createdAt: Date.now() - 172800000,
          updatedAt: Date.now() - 40000000,
        },
      ];
    }
    try {
      const records = await invoke<any[]>('list_notebooks');
      return records.map((r) => ({
        id: r.id,
        title: r.title,
        content: r.content,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      }));
    } catch (err) {
      console.error('list_notebooks IPC error:', err);
      return [];
    }
  },

  async deleteNotebook(id: string): Promise<void> {
    if (!isTauri()) return;
    try {
      await invoke('delete_notebook', { id });
    } catch (err) {
      console.error('delete_notebook IPC error:', err);
    }
  },

  async listChatThreads(notebookId: string): Promise<import('../types').ChatThread[]> {
    if (!isTauri()) {
      return [
        {
          id: 'default_thread',
          notebookId,
          title: 'Solid-State Electrolyte Synthesis',
          messages: [
            {
              id: '1',
              role: 'user',
              content: 'What are the main degradation mechanisms in solid-state lithium batteries?',
              timestamp: '10:42 AM',
            },
            {
              id: '2',
              role: 'assistant',
              content: 'Dendrite penetration across ceramic separators remains the principal failure mechanism during high-rate charging [2]. Solid ion conductors with high shear modulus provide mechanical suppression against lithium filament propagation [1].',
              timestamp: '10:42 AM',
            },
          ],
          createdAt: Date.now() - 86400000,
          updatedAt: Date.now(),
        },
      ];
    }
    try {
      const records = await invoke<any[]>('list_chat_threads', { notebookId });
      return records.map((r) => {
        let messages = [];
        try {
          messages = JSON.parse(r.messages_json);
        } catch {
          messages = [];
        }
        return {
          id: r.id,
          notebookId: r.notebook_id,
          title: r.title,
          messages,
          createdAt: r.created_at,
          updatedAt: r.updated_at,
        };
      });
    } catch (err) {
      console.error('list_chat_threads IPC error:', err);
      return [];
    }
  },

  async saveChatThread(thread: import('../types').ChatThread): Promise<void> {
    if (!isTauri()) return;
    try {
      await invoke('save_chat_thread', {
        thread: {
          id: thread.id,
          notebook_id: thread.notebookId,
          title: thread.title,
          messages_json: JSON.stringify(thread.messages),
          created_at: thread.createdAt,
          updated_at: thread.updatedAt,
        },
      });
    } catch (err) {
      console.error('save_chat_thread IPC error:', err);
    }
  },

  async deleteChatThread(id: string): Promise<void> {
    if (!isTauri()) return;
    try {
      await invoke('delete_chat_thread', { id });
    } catch (err) {
      console.error('delete_chat_thread IPC error:', err);
    }
  },

  async getFullArticle(title: string): Promise<import('../types').FullArticleRecord> {
    if (!isTauri()) {
      return {
        title,
        sections: [
          {
            sectionPath: 'Overview',
            text: `Comprehensive encyclopedia document for [[${title}]]. Fully indexed within the local Alexandria repository with dense vectors and BM25 postings lists.`,
          },
          {
            sectionPath: 'Historical Context & Fundamentals',
            text: `First synthesized and investigated in academic literature to overcome interfacial impedance bottlenecks. Demonstrates high ionic conductivity at ambient room temperatures.`,
          },
          {
            sectionPath: 'Electrochemical Performance',
            text: `Exhibits broad electrochemical stability window up to 4.5V vs Li/Li+. Compatible with high-nickel NMC-811 cathodes and pure lithium metal anodes.`,
          },
        ],
        fullText: `# ${title}\n\nComprehensive local encyclopedia document.\n\n## Overview\n\nFully indexed within the local Alexandria repository with dense vectors and BM25 postings lists.\n\n## Historical Context\n\nFirst synthesized to overcome interfacial impedance.\n\n## Electrochemical Performance\n\nExhibits broad electrochemical stability window.`,
      };
    }
    try {
      return await invoke<import('../types').FullArticleRecord>('get_full_article', { title });
    } catch (err) {
      console.error('get_full_article IPC error:', err);
      return {
        title,
        sections: [
          {
            sectionPath: 'Overview',
            text: `Local reference entry for [[${title}]].`,
          },
        ],
        fullText: `# ${title}\n\nLocal reference entry.`,
      };
    }
  },
};
