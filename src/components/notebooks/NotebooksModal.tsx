import React, { useState } from 'react';
import { BookMarked, Plus, X, Trash2, ArrowRight, Clock } from 'lucide-react';
import { NotebookSummary } from '../../types';

interface NotebooksModalProps {
  isOpen: boolean;
  onClose: () => void;
  notebooks: NotebookSummary[];
  activeNotebookId: string;
  onSelectNotebook: (id: string) => void;
  onCreateNotebook: (title: string) => Promise<void>;
  onDeleteNotebook: (id: string) => Promise<void>;
}

export const NotebooksModal: React.FC<NotebooksModalProps> = ({
  isOpen,
  onClose,
  notebooks,
  activeNotebookId,
  onSelectNotebook,
  onCreateNotebook,
  onDeleteNotebook,
}) => {
  const [newTitle, setNewTitle] = useState('');
  const [isCreating, setIsCreating] = useState(false);

  if (!isOpen) return null;

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    await onCreateNotebook(newTitle.trim());
    setNewTitle('');
    setIsCreating(false);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4 animate-in fade-in duration-150 select-none">
      <div 
        className="relative flex h-[580px] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-studio-border bg-studio-panel shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex h-14 shrink-0 items-center justify-between border-b border-studio-border bg-studio-card/80 px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg overflow-hidden border border-amber-500/30 shadow-sm bg-studio-bg">
              <img src="/alexandria-icon.png" alt="Alexandria" className="h-full w-full object-cover" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-bold text-white tracking-wide">
                  Alexandria Notebooks
                </h2>
                <span className="text-[10px] font-semibold text-emerald-400 border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.2 rounded">
                  Local SQLite
                </span>
              </div>
              <p className="text-[11px] text-studio-muted">
                Switch workspaces, manage research projects, or create a new notebook
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setIsCreating(!isCreating)}
              className="flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-600/15 px-2.5 py-1 text-xs font-semibold text-amber-300 hover:bg-amber-600/25 transition-all cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>New Notebook</span>
            </button>
            <button
              onClick={onClose}
              className="rounded-lg p-1.5 text-studio-muted hover:bg-studio-border hover:text-white transition-colors cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Create Input Box */}
        {isCreating && (
          <form onSubmit={handleCreate} className="border-b border-studio-border bg-studio-card/40 p-4">
            <div className="flex gap-2">
              <input
                type="text"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="Enter notebook title (e.g. Perovskite Solar Cells)..."
                className="flex-1 rounded-lg border border-amber-500/50 bg-studio-bg px-3 py-1.5 text-xs text-white placeholder-studio-muted outline-none"
                autoFocus
              />
              <button
                type="submit"
                className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-500 transition-colors cursor-pointer shadow-sm"
              >
                Create
              </button>
              <button
                type="button"
                onClick={() => setIsCreating(false)}
                className="rounded-lg border border-studio-border px-3 py-1.5 text-xs text-studio-muted hover:text-white transition-colors cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        {/* Notebooks List */}
        <div className="flex-1 overflow-y-auto p-6 space-y-3">
          {notebooks.map((nb) => {
            const isActive = nb.id === activeNotebookId;
            const updatedDate = new Date(nb.updatedAt).toLocaleDateString(undefined, {
              month: 'short',
              day: 'numeric',
              year: 'numeric',
            });

            return (
              <div
                key={nb.id}
                onClick={() => {
                  onSelectNotebook(nb.id);
                  onClose();
                }}
                className={`group flex items-center justify-between rounded-xl border p-4 transition-all cursor-pointer ${
                  isActive
                    ? 'border-amber-500/60 bg-amber-950/20 shadow-sm'
                    : 'border-studio-border bg-studio-card/40 hover:border-studio-border hover:bg-studio-card/70'
                }`}
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <div className={`flex h-9 w-9 items-center justify-center rounded-lg border shrink-0 ${
                    isActive
                      ? 'border-amber-500/40 bg-amber-500/10 text-amber-400'
                      : 'border-studio-border bg-studio-bg text-studio-muted group-hover:text-amber-300'
                  }`}>
                    <BookMarked className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-white truncate">
                        {nb.title}
                      </span>
                      {isActive && (
                        <span className="rounded bg-amber-500/15 border border-amber-500/30 px-1.5 py-0.2 text-[10px] font-bold text-amber-300">
                          Active
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2 text-[11px] text-studio-muted mt-0.5">
                      <Clock className="h-3 w-3" />
                      <span>Updated {updatedDate}</span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {notebooks.length > 1 && !isActive && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteNotebook(nb.id);
                      }}
                      className="opacity-40 group-hover:opacity-100 rounded-lg p-1.5 text-studio-muted hover:bg-red-500/10 hover:text-red-400 transition-all cursor-pointer"
                      title="Delete notebook"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                  <div className="flex items-center gap-1 text-xs text-studio-muted group-hover:text-amber-300 transition-colors">
                    <span>Open</span>
                    <ArrowRight className="h-3.5 w-3.5 group-hover:translate-x-0.5 transition-transform" />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
