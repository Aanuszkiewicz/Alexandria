import React, { useState } from 'react';
import { SourcesDrawer } from './components/sources/SourcesDrawer';
import { NotebookCanvas } from './components/editor/NotebookCanvas';
import { ResearchChat } from './components/chat/ResearchChat';
import { EvidenceCard } from './components/evidence/EvidenceCard';
import { 
  CitationEvidence, 
  ChatMessage, 
  PinnedSource, 
  ProjectNote,
  HardwareProfile 
} from './types';
import { Cpu, ShieldCheck } from 'lucide-react';

const INITIAL_NOTEBOOK_MARKDOWN = `# Comparative Electrolyte Breakdown

Solid-state batteries replace liquid organic electrolytes with solid ion conductors [1].

## Critical Bottlenecks

Dendrite penetration across ceramic separators remains the principal failure mechanism during high-rate charging [2].

Interlayer lithium alloys (such as Li-In) provide uniform lithium deposition and minimize stress concentrations at the solid electrolyte interface [1].`;

const MOCK_EVIDENCE_REGISTRY: Record<number, CitationEvidence> = {
  1: {
    index: 1,
    chunkId: "chunk_8849201",
    articleId: 28491,
    articleTitle: "Fast ion conductor",
    sectionPath: "Applications > Solid electrolytes",
    text: "Solid ion conductors, often referred to as fast ion conductors or superionic conductors, allow the rapid migration of ions through a rigid crystal lattice. In solid-state battery applications, these materials substitute flammable liquid organic electrolytes to enhance electrochemical stability and energy density.",
    score: 0.0321,
    stratum: 0
  },
  2: {
    index: 2,
    chunkId: "chunk_4920194",
    articleId: 19482,
    articleTitle: "Solid-state battery",
    sectionPath: "Failure mechanisms > Dendrite growth",
    text: "Dendrite penetration across ceramic separators remains the principal failure mechanism during high-rate charging. Localized current constriction at grain boundaries induces non-uniform lithium dissolution and short-circuits.",
    score: 0.0298,
    stratum: 0
  }
};

export const App: React.FC = () => {
  const [markdownContent, setMarkdownContent] = useState(INITIAL_NOTEBOOK_MARKDOWN);
  const [globalWikiEnabled, setGlobalWikiEnabled] = useState(true);
  const [selectedEvidence, setSelectedEvidence] = useState<CitationEvidence | null>(null);

  const [pinnedArticles, setPinnedArticles] = useState<PinnedSource[]>([
    { id: '1', title: 'Solid-state battery', pinnedAt: '2026-11-06' },
    { id: '2', title: 'Fast ion conductor', pinnedAt: '2026-11-06' },
    { id: '3', title: 'Lithium dendrite', pinnedAt: '2026-11-06' },
  ]);

  const [projectNotes, setProjectNotes] = useState<ProjectNote[]>([
    { id: '1', title: 'Dendrites', filename: 'Dendrites.md', updatedAt: '2026-11-06' },
    { id: '2', title: 'Ionic Calculations', filename: 'Ionic_calc.md', updatedAt: '2026-11-06' },
  ]);

  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: '1',
      role: 'user',
      content: 'What are the primary dendrite mitigation techniques?',
      timestamp: '11:40 AM'
    },
    {
      id: '2',
      role: 'assistant',
      content: `Ceramic separator dendrites are primarily mitigated using:
1. Interlayer lithium alloys (e.g., Li-In) [1].
2. Hot isostatic pressing during electrolyte sintering [2].`,
      timestamp: '11:41 AM',
      sources: [
        MOCK_EVIDENCE_REGISTRY[1],
        MOCK_EVIDENCE_REGISTRY[2]
      ]
    }
  ]);

  const hardwareProfile: HardwareProfile = {
    tier: 'Tier2_Standard',
    availableRamGb: 16.0,
    totalRamGb: 16.0,
    accelerator: 'Metal',
    generatorModel: 'Qwen2.5-7B-Instruct',
    quantization: 'Q4_K_M',
    contextWindow: 8192,
    rerankerEngine: 'FlashRank CPU'
  };

  const handleSendMessage = (query: string) => {
    const userMsg: ChatMessage = {
      id: Date.now().toString(),
      role: 'user',
      content: query,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    };
    setMessages((prev) => [...prev, userMsg]);

    // Local grounded synthesis simulation
    setTimeout(() => {
      const assistantMsg: ChatMessage = {
        id: (Date.now() + 1).toString(),
        role: 'assistant',
        content: `According to local records, fast ion conductors provide high ionic transference numbers which significantly suppresses electrodeposition instability [1].`,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        sources: [MOCK_EVIDENCE_REGISTRY[1]]
      };
      setMessages((prev) => [...prev, assistantMsg]);
    }, 600);
  };

  const handleInsertToCanvas = (text: string) => {
    setMarkdownContent((prev) => `${prev}\n\n${text}`);
  };

  const handleAddPinned = (title: string) => {
    setPinnedArticles((prev) => [
      ...prev,
      { id: Date.now().toString(), title, pinnedAt: new Date().toISOString() }
    ]);
  };

  const handleRemovePinned = (id: string) => {
    setPinnedArticles((prev) => prev.filter((p) => p.id !== id));
  };

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-studio-bg text-studio-text">
      {/* Top Application Header */}
      <header className="flex h-11 items-center justify-between border-b border-studio-border bg-studio-panel px-4 select-none">
        <div className="flex items-center gap-3">
          <span className="text-xs font-bold tracking-wider text-white">
            RESEARCH STUDIO
          </span>
          <span className="text-studio-muted">/</span>
          <span className="rounded bg-studio-card px-2 py-0.5 text-xs font-medium text-studio-text border border-studio-border">
            Notebook: Solid-State Battery Chemistry
          </span>
        </div>

        <div className="flex items-center gap-4 text-xs text-studio-muted">
          <div className="flex items-center gap-1.5 text-emerald-400">
            <ShieldCheck className="h-3.5 w-3.5" />
            <span>Zero-Network Local Airgap</span>
          </div>
          <span>•</span>
          <div className="flex items-center gap-1.5 text-blue-400">
            <Cpu className="h-3.5 w-3.5" />
            <span>Profile: {hardwareProfile.generatorModel} ({hardwareProfile.accelerator})</span>
          </div>
        </div>
      </header>

      {/* Main Tri-Pane Workspace */}
      <div className="flex flex-1 overflow-hidden">
        <SourcesDrawer
          globalWikiEnabled={globalWikiEnabled}
          onToggleGlobalWiki={setGlobalWikiEnabled}
          pinnedArticles={pinnedArticles}
          onRemovePinned={handleRemovePinned}
          onAddPinned={handleAddPinned}
          projectNotes={projectNotes}
          onAddNote={() => {
            const name = prompt("Note title:") || "Untitled";
            setProjectNotes((prev) => [
              ...prev,
              { id: Date.now().toString(), title: name, filename: `${name}.md`, updatedAt: new Date().toISOString() }
            ]);
          }}
          onSelectEvidence={setSelectedEvidence}
        />

        <NotebookCanvas
          content={markdownContent}
          onChange={setMarkdownContent}
          onCitationClick={setSelectedEvidence}
          evidenceRegistry={MOCK_EVIDENCE_REGISTRY}
          onSynthesize={() => handleSendMessage("Synthesize state of knowledge across pinned articles")}
        />

        <ResearchChat
          messages={messages}
          onSendMessage={handleSendMessage}
          onInsertToCanvas={handleInsertToCanvas}
          onCitationClick={setSelectedEvidence}
        />
      </div>

      {/* Interactive Evidence Card Modal */}
      <EvidenceCard
        evidence={selectedEvidence}
        onClose={() => setSelectedEvidence(null)}
        onPinArticle={(title) => handleAddPinned(title)}
      />
    </div>
  );
};
