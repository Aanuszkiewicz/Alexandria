import React, { useState } from 'react';
import { 
  BookMarked, 
  Globe2, 
  FileText, 
  Plus, 
  Trash2, 
  Search,
  Upload
} from 'lucide-react';
import { PinnedSource, ProjectNote } from '../../types';

interface SourcesDrawerProps {
  globalWikiEnabled: boolean;
  onToggleGlobalWiki: (enabled: boolean) => void;
  pinnedArticles: PinnedSource[];
  onRemovePinned: (id: string) => void;
  onAddPinned: (title: string) => void;
  projectNotes: ProjectNote[];
  onAddNote: () => void;
  onSelectEvidence: (evidence: any) => void;
}

export const SourcesDrawer: React.FC<SourcesDrawerProps> = ({
  globalWikiEnabled,
  onToggleGlobalWiki,
  pinnedArticles,
  onRemovePinned,
  onAddPinned,
  projectNotes,
}) => {
  const [newPinInput, setNewPinInput] = useState('');
  const [isSearching, setIsSearching] = useState(false);

  const handleAddPin = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPinInput.trim()) return;
    onAddPinned(newPinInput.trim());
    setNewPinInput('');
    setIsSearching(false);
  };

  return (
    <aside className="flex h-full w-72 flex-col border-r border-studio-border bg-studio-panel p-4 select-none">
      <div className="mb-4">
        <h2 className="text-xs font-bold uppercase tracking-wider text-studio-muted">
          Panel 1: Sources & Scope
        </h2>
      </div>

      {/* Global Wikipedia Grounding */}
      <div className="mb-6 rounded-lg border border-studio-border bg-studio-card/60 p-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Globe2 className="h-4 w-4 text-blue-400" />
            <span className="text-sm font-semibold text-studio-text">Global Wiki</span>
          </div>
          <label className="relative inline-flex cursor-pointer items-center">
            <input
              type="checkbox"
              checked={globalWikiEnabled}
              onChange={(e) => onToggleGlobalWiki(e.target.checked)}
              className="peer sr-only"
            />
            <div className="peer h-5 w-9 rounded-full bg-studio-border after:absolute after:left-[2px] after:top-[2px] after:h-4 after:w-4 after:rounded-full after:bg-white after:transition-all after:content-[''] peer-checked:bg-blue-600 peer-checked:after:translate-x-full" />
          </label>
        </div>
        <p className="mt-1 text-xs text-studio-muted">
          9.45M passages (Stratum A & B)
        </p>
      </div>

      {/* Pinned Wikipedia Articles */}
      <div className="mb-6 flex-1 overflow-y-auto">
        <div className="mb-2 flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-studio-muted">
            <BookMarked className="h-3.5 w-3.5 text-blue-400" />
            <span>Pinned Wikipedia</span>
          </div>
          <button
            onClick={() => setIsSearching(!isSearching)}
            className="rounded p-1 text-studio-muted hover:bg-studio-border hover:text-studio-text"
            title="Pin an article"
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
                className="group flex items-center justify-between rounded px-2 py-1.5 text-xs hover:bg-studio-card"
              >
                <span className="truncate text-studio-text font-mono text-[11px]">
                  [[{pin.title}]]
                </span>
                <button
                  onClick={() => onRemovePinned(pin.id)}
                  className="opacity-0 group-hover:opacity-100 text-studio-muted hover:text-red-400"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            ))
          )}
        </div>

        {/* Project Notes Section */}
        <div className="mt-6">
          <div className="mb-2 flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-studio-muted">
              <FileText className="h-3.5 w-3.5 text-emerald-400" />
              <span>Project Notes</span>
            </div>
          </div>
          <div className="space-y-1">
            {projectNotes.map((note) => (
              <div
                key={note.id}
                className="flex items-center gap-2 rounded px-2 py-1.5 text-xs text-studio-text hover:bg-studio-card cursor-pointer"
              >
                <FileText className="h-3 w-3 text-studio-muted" />
                <span className="truncate">{note.filename}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Drag & Drop Import Target */}
      <div className="rounded-lg border border-dashed border-studio-border p-3 text-center hover:border-blue-500/50 hover:bg-studio-card/30 transition-all cursor-pointer">
        <Upload className="mx-auto h-5 w-5 text-studio-muted" />
        <span className="mt-1 block text-xs font-medium text-studio-text">
          Drop PDF / Markdown
        </span>
        <span className="text-[10px] text-studio-muted">
          Locally indexed to app_state.sqlite
        </span>
      </div>
    </aside>
  );
};
