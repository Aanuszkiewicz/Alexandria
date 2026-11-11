import React, { useState, useEffect, useRef } from 'react';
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
import { Cpu, ShieldCheck, User } from 'lucide-react';
import { api } from './services/tauri';
import { ProfileModal } from './components/profile/ProfileModal';

const INITIAL_NOTEBOOK_MARKDOWN = `# Comparative Electrolyte Breakdown

Solid-state batteries replace liquid organic electrolytes with solid ion conductors [1].

## Critical Bottlenecks

Dendrite penetration across ceramic separators remains the principal failure mechanism during high-rate charging [2].

Interlayer lithium alloys (such as Li-In) provide uniform lithium deposition and minimize stress concentrations at the solid electrolyte interface [1].`;

const INITIAL_EVIDENCE: Record<number, CitationEvidence> = {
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

const DEFAULT_PROJECT_NOTES: ProjectNote[] = [
  {
    id: 'note_dendrites',
    title: 'Dendrites',
    filename: 'Dendrites.md',
    content: `# Dendrite Formation & Mitigation Mechanisms

Localized current constriction at grain boundaries induces non-uniform lithium dissolution and short-circuits [2].

## Experimental Countermeasures
1. Iso-static compression during electrolyte sintering.
2. Interfacial coatings utilizing [[Fast ion conductor]] ceramics to block preferential lithium nucleation paths [1].`,
    updatedAt: new Date().toISOString()
  },
  {
    id: 'note_ionic_calc',
    title: 'Ionic Calculations',
    filename: 'Ionic_calc.md',
    content: `# Ionic Transport Dynamics

Nernst-Einstein conductivity calculation:
$$\\sigma = \\frac{n q^2 D}{k_B T}$$

Lithium transference number $t_{\\text{Li}^+} \\ge 0.85$ required for suppression of space-charge layer growth [1].

## Target Specifications
- Minimum ionic conductivity: $10^{-3}\\text{ S/cm}$ at $25^\\circ\\text{C}$.
- Shear modulus: $> 8.5\\text{ GPa}$ to prevent mechanical puncture.`,
    updatedAt: new Date().toISOString()
  }
];

export const App: React.FC = () => {
  const [activeNoteId, setActiveNoteId] = useState<string>('default_notebook');
  const [markdownContent, setMarkdownContent] = useState(INITIAL_NOTEBOOK_MARKDOWN);
  const [globalWikiEnabled, setGlobalWikiEnabled] = useState(true);
  const [selectedEvidence, setSelectedEvidence] = useState<CitationEvidence | null>(null);
  const [evidenceRegistry, setEvidenceRegistry] = useState<Record<number, CitationEvidence>>(INITIAL_EVIDENCE);
  const [isGenerating, setIsGenerating] = useState(false);

  const [pinnedArticles, setPinnedArticles] = useState<PinnedSource[]>([
    { id: '1', title: 'Solid-state battery', pinnedAt: '2026-11-06' },
    { id: '2', title: 'Fast ion conductor', pinnedAt: '2026-11-06' },
    { id: '3', title: 'Lithium dendrite', pinnedAt: '2026-11-06' },
  ]);

  const [projectNotes, setProjectNotes] = useState<ProjectNote[]>(DEFAULT_PROJECT_NOTES);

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
        INITIAL_EVIDENCE[1],
        INITIAL_EVIDENCE[2]
      ]
    }
  ]);

  const [hardwareProfile, setHardwareProfile] = useState<HardwareProfile>({
    tier: 'Tier2_Standard',
    availableRamGb: 16.0,
    totalRamGb: 16.0,
    cpuCores: 10,
    accelerator: 'Metal',
    chipName: 'Apple M5',
    generatorModel: 'Qwen2.5-7B-Instruct',
    quantization: 'Q4_K_M',
    contextWindow: 8192,
    gpuLayers: 33,
    rerankerEngine: 'FlashRank CPU'
  });

  const [isProfileModalOpen, setIsProfileModalOpen] = useState(false);

  const saveTimeoutRef = useRef<number | null>(null);

  // Initialize hardware profile and load SQLite state on mount
  useEffect(() => {
    async function initApp() {
      // 1. Probe hardware
      const profile = await api.getHardwareProfile();
      setHardwareProfile(profile);

      // 2. Load pinned sources from SQLite
      const sources = await api.getPinnedSources();
      if (sources.length > 0) {
        setPinnedArticles(sources);
      }

      // 3. Load project notes from SQLite
      const notes = await api.listProjectNotes();
      if (notes.length > 0) {
        setProjectNotes(notes);
      } else {
        // Seed default project notes into SQLite
        for (const note of DEFAULT_PROJECT_NOTES) {
          await api.saveProjectNote(note);
        }
      }

      // 4. Load saved main notebook
      const saved = await api.loadNotebookState('default_notebook');
      if (saved && saved.content) {
        setMarkdownContent(saved.content);
      } else {
        await api.saveNotebookState({
          id: 'default_notebook',
          title: 'Solid-State Battery Chemistry',
          content: INITIAL_NOTEBOOK_MARKDOWN,
          created_at: Date.now(),
          updated_at: Date.now(),
        });
      }
    }

    initApp();
  }, []);

  // Debounced auto-save of active note content
  useEffect(() => {
    if (saveTimeoutRef.current) {
      window.clearTimeout(saveTimeoutRef.current);
    }

    saveTimeoutRef.current = window.setTimeout(() => {
      if (activeNoteId === 'default_notebook') {
        api.saveNotebookState({
          id: 'default_notebook',
          title: 'Solid-State Battery Chemistry',
          content: markdownContent,
          created_at: Date.now(),
          updated_at: Date.now(),
        });
      } else {
        const note = projectNotes.find((n) => n.id === activeNoteId);
        if (note) {
          const updatedNote: ProjectNote = {
            ...note,
            content: markdownContent,
            updatedAt: new Date().toISOString(),
          };
          api.saveProjectNote(updatedNote);
          setProjectNotes((prev) =>
            prev.map((n) => (n.id === activeNoteId ? updatedNote : n))
          );
        }
      }
    }, 1000);

    return () => {
      if (saveTimeoutRef.current) {
        window.clearTimeout(saveTimeoutRef.current);
      }
    };
  }, [markdownContent, activeNoteId, projectNotes]);

  // Handle switching between notes
  const handleSelectNote = async (id: string) => {
    // 1. Flush-save current active note first
    if (activeNoteId === 'default_notebook') {
      await api.saveNotebookState({
        id: 'default_notebook',
        title: 'Solid-State Battery Chemistry',
        content: markdownContent,
        created_at: Date.now(),
        updated_at: Date.now(),
      });
    } else {
      const currentNote = projectNotes.find((n) => n.id === activeNoteId);
      if (currentNote) {
        await api.saveProjectNote({
          ...currentNote,
          content: markdownContent,
          updatedAt: new Date().toISOString(),
        });
      }
    }

    // 2. Load target note
    setActiveNoteId(id);
    if (id === 'default_notebook') {
      const saved = await api.loadNotebookState('default_notebook');
      setMarkdownContent(saved?.content || INITIAL_NOTEBOOK_MARKDOWN);
    } else {
      const note = projectNotes.find((n) => n.id === id);
      if (note && note.content) {
        setMarkdownContent(note.content);
      } else {
        const fetched = await api.getProjectNote(id);
        setMarkdownContent(fetched?.content || `# ${note?.title || 'Note'}\n\nStart writing notes...`);
      }
    }
  };

  // Create a new project note
  const handleAddNote = async () => {
    const rawTitle = prompt("Enter note title:") || `Note_${Date.now().toString().slice(-4)}`;
    const title = rawTitle.trim();
    const filename = title.endsWith('.md') ? title : `${title}.md`;
    const newNote: ProjectNote = {
      id: `note_${Date.now()}`,
      title,
      filename,
      content: `# ${title}\n\nStart writing grounded notes with [[WikiLinks]] and [1] citations...`,
      updatedAt: new Date().toISOString(),
    };

    await api.saveProjectNote(newNote);
    setProjectNotes((prev) => [newNote, ...prev]);
    setActiveNoteId(newNote.id);
    setMarkdownContent(newNote.content || '');
  };

  // Delete a project note
  const handleDeleteNote = async (id: string) => {
    await api.deleteProjectNote(id);
    setProjectNotes((prev) => prev.filter((n) => n.id !== id));
    if (activeNoteId === id) {
      handleSelectNote('default_notebook');
    }
  };

  // Handle grounded chat message synthesis
  const handleSendMessage = async (query: string) => {
    const userMsg: ChatMessage = {
      id: Date.now().toString(),
      role: 'user',
      content: query,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    };
    setMessages((prev) => [...prev, userMsg]);
    setIsGenerating(true);

    try {
      let registeredSources: CitationEvidence[] = [];

      // 1. Dual-path hybrid search only executed when Knowledge Grounding (RAG) is enabled
      if (globalWikiEnabled) {
        const pinnedTitles = pinnedArticles.map((p) => p.title);
        const candidates = await api.searchCorpus(query, 5, pinnedTitles);

        // Synchronously assign new citation indices
        const currentIndices = Object.keys(evidenceRegistry).map(Number);
        const startIndex = currentIndices.length > 0 ? Math.max(...currentIndices) : 0;

        registeredSources = candidates.map((cand, idx) => ({
          ...cand,
          index: startIndex + idx + 1,
        }));

        // Update registry with all newly registered sources
        setEvidenceRegistry((prev) => {
          const next = { ...prev };
          registeredSources.forEach((ev) => {
            next[ev.index] = ev;
          });
          return next;
        });
      }

      // 2. Synthesize answer: grounded with citations if RAG is on, direct if RAG is disabled
      const answer = await api.synthesizeAnswer(query, registeredSources);

      const assistantMsg: ChatMessage = {
        id: (Date.now() + 1).toString(),
        role: 'assistant',
        content: answer,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        sources: registeredSources.length > 0 ? registeredSources.slice(0, 3) : undefined,
      };

      setMessages((prev) => [...prev, assistantMsg]);
    } catch (err) {
      console.error('Failed to generate synthesis:', err);
      const errorMsg: ChatMessage = {
        id: (Date.now() + 1).toString(),
        role: 'assistant',
        content: 'Unable to complete local synthesis. Please ensure the local inference sidecar is initialized.',
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      };
      setMessages((prev) => [...prev, errorMsg]);
    } finally {
      setIsGenerating(false);
    }
  };

  const handleInsertToCanvas = (text: string) => {
    setMarkdownContent((prev) => `${prev}\n\n${text}`);
  };

  const handleAddPinned = async (title: string) => {
    const cleanTitle = title.replace(/^\[\[/, '').replace(/\]\]$/, '').trim();
    if (!cleanTitle) return;

    if (pinnedArticles.some((p) => p.title.toLowerCase() === cleanTitle.toLowerCase())) {
      return;
    }

    const newPin = await api.addPinnedSource(cleanTitle);
    if (newPin) {
      setPinnedArticles((prev) => [...prev, newPin]);
    }
  };

  const handleRemovePinned = async (id: string) => {
    await api.removePinnedSource(id);
    setPinnedArticles((prev) => prev.filter((p) => p.id !== id));
  };

  // Compute active document title for top application bar
  const activeDocTitle = activeNoteId === 'default_notebook'
    ? 'Notebook: Solid-State Battery Chemistry'
    : `Project Note: ${projectNotes.find((n) => n.id === activeNoteId)?.filename || 'Untitled.md'}`;

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-studio-bg text-studio-text">
      {/* Top Application Header */}
      <header className="flex h-11 items-center justify-between border-b border-studio-border bg-studio-panel px-4 select-none">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <span className="text-xs font-black tracking-widest text-white">
              ALEXANDRIA
            </span>
            <span className="hidden md:inline text-[9px] uppercase font-semibold tracking-wider text-amber-400 border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 rounded">
              Own your intelligence
            </span>
          </div>
          <span className="text-studio-muted">/</span>
          <span className="rounded bg-studio-card px-2.5 py-0.5 text-xs font-medium text-studio-text border border-studio-border">
            {activeDocTitle}
          </span>
        </div>

        <div className="flex items-center gap-3 text-xs text-studio-muted">
          <div className="flex items-center gap-1.5 text-emerald-400">
            <ShieldCheck className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Zero-Network Local Airgap</span>
          </div>
          <span>•</span>
          <button
            onClick={() => setIsProfileModalOpen(true)}
            className="flex items-center gap-2 rounded-lg border border-studio-border bg-studio-card/80 px-2.5 py-1 text-xs text-studio-text hover:bg-studio-border hover:border-blue-500/40 transition-all cursor-pointer group shadow-sm"
            title="Click to open Hardware Discovery & Model Selection Profile"
          >
            <div className="flex h-4 w-4 items-center justify-center rounded-full bg-blue-500/10 text-blue-400 border border-blue-500/20 group-hover:scale-110 transition-transform">
              <Cpu className="h-2.5 w-2.5" />
            </div>
            <span className="font-medium text-white group-hover:text-blue-300 transition-colors">
              Profile: {hardwareProfile.generatorModel}
            </span>
            <span className="text-[10px] text-blue-400 bg-blue-500/10 px-1.5 py-0.2 rounded border border-blue-500/20">
              {hardwareProfile.accelerator}
            </span>
          </button>
          <button
            onClick={() => setIsProfileModalOpen(true)}
            className="flex h-7 w-7 items-center justify-center rounded-full border border-studio-border bg-studio-card text-studio-muted hover:text-white hover:border-blue-500/50 hover:bg-studio-border transition-colors cursor-pointer"
            title="Profile & Hardware Diagnostics"
          >
            <User className="h-3.5 w-3.5" />
          </button>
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
          onSynthesizePinned={() => handleSendMessage(`Synthesize a comprehensive research overview across pinned sources: ${pinnedArticles.map(p => `[[${p.title}]]`).join(", ")}`)}
          projectNotes={projectNotes}
          activeNoteId={activeNoteId}
          onSelectNote={handleSelectNote}
          onAddNote={handleAddNote}
          onDeleteNote={handleDeleteNote}
          onSelectEvidence={setSelectedEvidence}
        />

        <NotebookCanvas
          content={markdownContent}
          onChange={setMarkdownContent}
          onCitationClick={setSelectedEvidence}
          evidenceRegistry={evidenceRegistry}
          onPinArticle={handleAddPinned}
        />

        <ResearchChat
          messages={messages}
          onSendMessage={handleSendMessage}
          onInsertToCanvas={handleInsertToCanvas}
          onCitationClick={setSelectedEvidence}
          isGenerating={isGenerating}
          isRagEnabled={globalWikiEnabled}
          onToggleRag={setGlobalWikiEnabled}
        />
      </div>

      {/* Interactive Evidence Card Modal */}
      <EvidenceCard
        evidence={selectedEvidence}
        onClose={() => setSelectedEvidence(null)}
        onPinArticle={(title) => handleAddPinned(title)}
      />

      {/* Hardware Discovery & Model Selection Profile Modal */}
      <ProfileModal
        isOpen={isProfileModalOpen}
        onClose={() => setIsProfileModalOpen(false)}
        hardwareProfile={hardwareProfile}
        onRefreshProfile={async () => {
          const profile = await api.getHardwareProfile();
          setHardwareProfile(profile);
        }}
      />
    </div>
  );
};
