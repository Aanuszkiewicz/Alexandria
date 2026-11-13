import React, { useState } from 'react';
import { 
  BookMarked, 
  Globe2, 
  FileText, 
  Plus, 
  Trash2, 
  Search, 
  Upload,
  BookOpenCheck,
  BookOpen,
  Loader2,
  Sparkles,
  Folder,
  FolderPlus,
  GripVertical
} from 'lucide-react';
import { PinnedSource, ProjectNote } from '../../types';
import { api } from '../../services/tauri';

interface SourcesDrawerProps {
  globalWikiEnabled: boolean;
  onToggleGlobalWiki: (enabled: boolean) => void;
  pinnedArticles: PinnedSource[];
  onRemovePinned: (id: string) => void;
  onAddPinned: (title: string) => void;
  onSynthesizePinned: () => void;
  projectNotes: ProjectNote[];
  activeNoteId: string;
  onSelectNote: (id: string) => void;
  onAddNote: (folder?: string) => void;
  onDeleteNote: (id: string) => void;
  onSelectEvidence: (evidence: any) => void;
  onSelectArticle?: (title: string) => void;
}

export const SourcesDrawer: React.FC<SourcesDrawerProps> = ({
  globalWikiEnabled,
  onToggleGlobalWiki,
  pinnedArticles,
  onRemovePinned,
  onAddPinned,
  onSynthesizePinned,
  projectNotes,
  activeNoteId,
  onSelectNote,
  onAddNote,
  onDeleteNote,
  onSelectEvidence,
  onSelectArticle,
}) => {
  const [newPinInput, setNewPinInput] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const [loadingPinId, setLoadingPinId] = useState<string | null>(null);
  const [selectedFolder, setSelectedFolder] = useState<string>('all');
  const [isAddingFolder, setIsAddingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');

  const handleAddPin = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPinInput.trim()) return;
    onAddPinned(newPinInput.trim());
    setNewPinInput('');
    setIsSearching(false);
  };

  const handlePinClick = async (pin: PinnedSource) => {
    if (onSelectArticle) {
      onSelectArticle(pin.title);
      return;
    }
    setLoadingPinId(pin.id);
    try {
      const candidates = await api.searchCorpus(pin.title, 1, [pin.title]);
      if (candidates.length > 0) {
        onSelectEvidence(candidates[0]);
      } else {
        onSelectEvidence({
          index: 1,
          chunkId: `pin_${pin.id}`,
          articleId: 0,
          articleTitle: pin.title,
          sectionPath: 'Overview',
          text: `Pinned reference: [[${pin.title}]]. Actively prioritized in dual-path hybrid search with +0.05 RRF bias boost.`,
          score: 1.0,
          stratum: 0,
        });
      }
    } catch (err) {
      console.error('Failed to load pinned evidence:', err);
    } finally {
      setLoadingPinId(null);
    }
  };

  return (
    <aside className="flex h-full w-72 flex-col border-r border-studio-border bg-studio-panel p-4 select-none">
      <div className="mb-4">
        <h2 className="text-xs font-bold uppercase tracking-wider text-studio-muted">
          Sources & Scope
        </h2>
      </div>

      {/* Knowledge Grounding / RAG Toggle */}
      <div className={`mb-4 rounded-xl border p-3 transition-all ${
        globalWikiEnabled 
          ? 'border-amber-500/40 bg-amber-950/20' 
          : 'border-studio-border bg-studio-card/40'
      }`}>
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Globe2 className={`h-4 w-4 ${globalWikiEnabled ? 'text-amber-400' : 'text-studio-muted'}`} />
            <div>
              <span className="text-xs font-bold text-white block">Knowledge RAG</span>
              <span className={`text-[10px] font-medium ${globalWikiEnabled ? 'text-amber-300' : 'text-studio-muted'}`}>
                {globalWikiEnabled ? 'Active (Vector & Lexical)' : 'Disabled (Direct Mode)'}
              </span>
            </div>
          </div>
          <label className="relative inline-flex cursor-pointer items-center">
            <input
              type="checkbox"
              checked={globalWikiEnabled}
              onChange={(e) => onToggleGlobalWiki(e.target.checked)}
              className="peer sr-only"
            />
            <div className="peer h-5 w-9 rounded-full bg-studio-border after:absolute after:left-[2px] after:top-[2px] after:h-4 after:w-4 after:rounded-full after:bg-white after:transition-all after:content-[''] peer-checked:bg-amber-600 peer-checked:after:translate-x-full shadow-inner" />
          </label>
        </div>
        <p className="mt-1.5 text-[11px] text-studio-muted leading-tight">
          {globalWikiEnabled 
            ? 'Queries 9.45M local Wikipedia chunks & generates verified citations.' 
            : 'Bypasses vector database. Pure parametric model reasoning.'}
        </p>
      </div>

      {/* Pinned Wikipedia Articles */}
      <div className="mb-4 flex-1 overflow-y-auto">
        <div className="mb-2 flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-studio-muted">
            <BookMarked className="h-3.5 w-3.5 text-amber-400" />
            <span>Pinned Sources ({pinnedArticles.length})</span>
          </div>
          <button
            onClick={() => setIsSearching(!isSearching)}
            className="rounded p-1 text-studio-muted hover:bg-studio-border hover:text-studio-text transition-all cursor-pointer"
            title="Pin an article to bias hybrid search (+0.05)"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </div>

        {isSearching && (
          <form onSubmit={handleAddPin} className="mb-2">
            <div className="flex items-center gap-1 rounded border border-blue-500/50 bg-studio-bg px-2 py-1">
              <Search className="h-3 w-3 text-studio-muted" />
              <input
                type="text"
                value={newPinInput}
                onChange={(e) => setNewPinInput(e.target.value)}
                placeholder="[[Article Title]]"
                className="w-full bg-transparent text-xs text-studio-text outline-none"
                autoFocus
              />
            </div>
          </form>
        )}

        <div className="space-y-1">
          {pinnedArticles.length === 0 ? (
            <p className="py-2 text-xs italic text-studio-muted">No pinned articles yet.</p>
          ) : (
            pinnedArticles.map((pin) => (
              <div
                key={pin.id}
                draggable={true}
                onDragStart={(e) => {
                  e.dataTransfer.setData('text/plain', `alexandria-article:${pin.title}`);
                  e.dataTransfer.setData('text/alexandria-article-title', pin.title);
                  e.dataTransfer.setData('text/alexandria-source-type', 'article');
                  e.dataTransfer.effectAllowed = 'copy';
                }}
                onClick={() => handlePinClick(pin)}
                className="group flex items-center justify-between rounded-md border border-studio-border/30 bg-studio-card/30 px-2 py-1.5 text-xs hover:border-amber-500/40 hover:bg-studio-card cursor-grab active:cursor-grabbing select-none transition-all"
                title={`Click to inspect evidence or drag to Research Chat: [[${pin.title}]]`}
              >
                <div className="flex items-center gap-1.5 truncate flex-1 min-w-0">
                  <GripVertical className="h-3 w-3 text-studio-muted/40 group-hover:text-amber-400/70 shrink-0" />
                  {loadingPinId === pin.id ? (
                    <Loader2 className="h-3.5 w-3.5 text-amber-400 animate-spin shrink-0" />
                  ) : (
                    <BookOpen className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                  )}
                  <span className="truncate text-studio-text font-mono text-[11px] group-hover:text-amber-300">
                    [[{pin.title}]]
                  </span>
                </div>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onRemovePinned(pin.id);
                  }}
                  className="opacity-0 group-hover:opacity-100 text-studio-muted hover:text-red-400 transition-all p-1 rounded hover:bg-studio-border cursor-pointer"
                  title="Unpin article"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            ))
          )}
        </div>

        {/* Synthesize Pinned Sources Action Button (Understated & Selectable) */}
        {pinnedArticles.length > 0 && (
          <button
            onClick={onSynthesizePinned}
            className="mt-2.5 flex w-full items-center justify-center gap-2 rounded-lg border border-studio-border bg-studio-card/70 py-1.5 px-3 text-xs font-medium text-studio-text hover:bg-studio-border hover:border-studio-border/90 hover:text-white transition-all shadow-sm cursor-pointer group"
            title="Synthesize state of knowledge across all pinned Wikipedia articles into chat & active note"
          >
            <Sparkles className="h-3.5 w-3.5 text-amber-400 group-hover:scale-110 transition-transform" />
            <span>Synthesize Pinned ({pinnedArticles.length})</span>
          </button>
        )}

        {/* Project Notes Section with Folders */}
        <div className="mt-6 border-t border-studio-border/60 pt-4">
          <div className="mb-2 flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-studio-muted">
              <FileText className="h-3.5 w-3.5 text-emerald-400" />
              <span>Project Notes</span>
            </div>
            <div className="flex items-center gap-1">
              <button
                onClick={() => setIsAddingFolder(!isAddingFolder)}
                className="rounded p-1 text-studio-muted hover:bg-studio-border hover:text-studio-text transition-all cursor-pointer"
                title="Create a new folder for notes"
              >
                <FolderPlus className="h-3.5 w-3.5" />
              </button>
              <button
                onClick={() => onAddNote(selectedFolder === 'all' ? undefined : selectedFolder)}
                className="rounded p-1 text-studio-muted hover:bg-studio-border hover:text-studio-text transition-all cursor-pointer"
                title="Create new project note in current folder"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* New Folder Inline Form */}
          {isAddingFolder && (
            <div className="mb-2 flex items-center gap-1 rounded border border-emerald-500/50 bg-studio-bg px-2 py-1">
              <Folder className="h-3 w-3 text-emerald-400 shrink-0" />
              <input
                type="text"
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                placeholder="Folder name (press Enter)..."
                className="w-full bg-transparent text-xs text-white outline-none"
                autoFocus
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && newFolderName.trim()) {
                    e.preventDefault();
                    setSelectedFolder(newFolderName.trim());
                    setIsAddingFolder(false);
                    onAddNote(newFolderName.trim());
                    setNewFolderName('');
                  } else if (e.key === 'Escape') {
                    setIsAddingFolder(false);
                  }
                }}
              />
            </div>
          )}

          {/* Folder Pills Bar */}
          <div className="flex items-center gap-1 overflow-x-auto pb-1.5 mb-2 text-[10px]">
            {['all', ...Array.from(new Set(projectNotes.map((n) => n.folder || 'General')))].map((f) => (
              <button
                key={f}
                onClick={() => setSelectedFolder(f)}
                className={`rounded px-2 py-0.5 font-medium transition-colors cursor-pointer shrink-0 ${
                  selectedFolder === f 
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40' 
                    : 'bg-studio-card/80 text-studio-muted hover:text-white border border-studio-border/50'
                }`}
              >
                {f === 'all' ? 'All Notes' : f}
              </button>
            ))}
          </div>

          <div className="space-y-1">
            {/* Primary Synthesis Notebook */}
            {(selectedFolder === 'all' || selectedFolder === 'General') && (
              <div
                role="button"
                tabIndex={0}
                draggable={true}
                onDragStart={(e) => {
                  e.dataTransfer.setData('text/plain', 'alexandria-note:default_notebook');
                  e.dataTransfer.setData('text/alexandria-note-id', 'default_notebook');
                  e.dataTransfer.setData('text/alexandria-note-title', 'Comparative Electrolyte');
                  e.dataTransfer.setData('text/alexandria-source-type', 'note');
                  e.dataTransfer.effectAllowed = 'copy';
                }}
                onClick={() => onSelectNote('default_notebook')}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectNote('default_notebook');
                  }
                }}
                className={`group flex w-full items-center justify-between rounded px-2 py-1.5 text-xs text-left transition-all cursor-grab active:cursor-grabbing select-none ${
                  activeNoteId === 'default_notebook'
                    ? 'bg-amber-600/20 text-amber-300 font-semibold border border-amber-500/40'
                    : 'text-studio-text hover:bg-studio-card border border-transparent'
                }`}
                title="Click to open or drag to Research Chat to reference"
              >
                <div className="flex items-center gap-1.5 truncate">
                  <GripVertical className="h-3 w-3 text-studio-muted/40 group-hover:text-amber-400/70 shrink-0" />
                  <BookOpenCheck className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                  <span className="truncate">Comparative Electrolyte</span>
                </div>
              </div>
            )}

            {/* Individual Project Notes */}
            {projectNotes
              .filter((note) => selectedFolder === 'all' || (note.folder || 'General') === selectedFolder)
              .map((note) => (
                <div
                  key={note.id}
                  role="button"
                  tabIndex={0}
                  draggable={true}
                  onDragStart={(e) => {
                    e.dataTransfer.setData('text/plain', `alexandria-note:${note.id}`);
                    e.dataTransfer.setData('text/alexandria-note-id', note.id);
                    e.dataTransfer.setData('text/alexandria-note-title', note.filename || note.title);
                    e.dataTransfer.setData('text/alexandria-source-type', 'note');
                    e.dataTransfer.effectAllowed = 'copy';
                  }}
                  className={`group flex items-center justify-between rounded px-2 py-1.5 text-xs transition-all cursor-grab active:cursor-grabbing select-none ${
                    activeNoteId === note.id
                      ? 'bg-amber-500/15 text-amber-200 font-semibold border border-amber-500/40'
                      : 'text-studio-text hover:bg-studio-card border border-transparent'
                  }`}
                  onClick={() => onSelectNote(note.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectNote(note.id);
                    }
                  }}
                  title="Click to open or drag to Research Chat to reference"
                >
                  <div className="flex items-center gap-1.5 truncate flex-1 min-w-0">
                    <GripVertical className="h-3 w-3 text-studio-muted/40 group-hover:text-amber-400/70 shrink-0" />
                    <FileText className={`h-3.5 w-3.5 shrink-0 ${activeNoteId === note.id ? 'text-amber-400' : 'text-studio-muted'}`} />
                    <span className="truncate">{note.filename}</span>
                    <span className="text-[9px] text-studio-muted bg-studio-bg px-1 rounded border border-studio-border/40 shrink-0">
                      {note.folder || 'General'}
                    </span>
                  </div>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteNote(note.id);
                    }}
                    className="opacity-40 group-hover:opacity-100 text-studio-muted hover:text-red-400 transition-all p-0.5 ml-1 cursor-pointer"
                    title="Delete note"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              ))}
          </div>
        </div>
      </div>

      {/* Drag & Drop Import Target */}
      <div 
        onClick={() => onAddNote()}
        className="rounded-lg border border-dashed border-studio-border p-3 text-center hover:border-amber-500/50 hover:bg-studio-card/30 transition-all cursor-pointer select-none"
      >
        <Upload className="mx-auto h-5 w-5 text-studio-muted" />
        <span className="mt-1 block text-xs font-medium text-studio-text">
          + New Note / Drop Doc
        </span>
        <span className="text-[10px] text-studio-muted">
          Persisted to app_state.sqlite
        </span>
      </div>
    </aside>
  );
};
