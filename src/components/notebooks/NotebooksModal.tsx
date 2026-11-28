import React, { useEffect, useRef, useState } from 'react';
import { BookText, Check, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import { NotebookSummary } from '../../types';
import { IconButton } from '../common/Tooltip';

interface NotebooksModalProps {
  isOpen: boolean;
  onClose: () => void;
  notebooks: NotebookSummary[];
  activeNotebookId: string;
  onSelect: (id: string) => void;
  onCreate: (title: string) => Promise<void>;
  onRename: (id: string, title: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}

export const NotebooksModal: React.FC<NotebooksModalProps> = ({ isOpen, onClose, notebooks, activeNotebookId, onSelect, onCreate, onRename, onDelete }) => {
  const [query, setQuery] = useState('');
  const [creating, setCreating] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [armed, setArmed] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  // The parent passes a fresh `onClose` on every render (and re-renders on a timer), so keep it
  // in a ref: the reset below must run only when the modal opens, or it wipes what's being typed.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen) return;
    setQuery('');
    setCreating(false);
    setRenaming(null);
    window.setTimeout(() => searchRef.current?.focus(), 0);
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onCloseRef.current(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen]);

  if (!isOpen) return null;

  const filtered = notebooks.filter((n) => n.title.toLowerCase().includes(query.toLowerCase()));

  const create = async () => {
    const t = newTitle.trim();
    if (!t) return;
    setNewTitle('');
    setCreating(false);
    await onCreate(t);
  };

  return (
    <div className="fixed inset-0 z-[500] flex items-start justify-center bg-black/50 p-6 pt-[12vh] backdrop-blur-sm" onMouseDown={onClose}>
      <div onMouseDown={(e) => e.stopPropagation()} className="w-full max-w-lg overflow-hidden rounded-2xl border border-studio-border bg-studio-panel shadow-pop animate-pop">
        <div className="flex items-center gap-2 border-b border-studio-border px-3.5 py-2.5">
          <Search className="h-4 w-4 text-studio-muted" />
          <input
            ref={searchRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && filtered[0]) onSelect(filtered[0].id);
            }}
            placeholder="Find a notebook"
            className="flex-1 bg-transparent text-sm text-studio-strong outline-none placeholder:text-studio-muted"
          />
          <IconButton label="Close" kbd="Esc" onClick={onClose}>
            <X className="h-4 w-4" />
          </IconButton>
        </div>

        <ul className="max-h-[50vh] overflow-y-auto p-1.5">
          {filtered.map((nb) => {
            const isActive = nb.id === activeNotebookId;
            return (
              <li key={nb.id}>
                {renaming === nb.id ? (
                  <div className="flex items-center gap-2 rounded-lg px-2.5 py-2">
                    <BookText className="h-4 w-4 shrink-0 text-studio-muted" />
                    <input
                      autoFocus
                      value={renameValue}
                      onFocus={(e) => e.currentTarget.select()}
                      onChange={(e) => setRenameValue(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') { onRename(nb.id, renameValue); setRenaming(null); }
                        if (e.key === 'Escape') { e.stopPropagation(); setRenaming(null); }
                      }}
                      onBlur={() => { onRename(nb.id, renameValue); setRenaming(null); }}
                      className="flex-1 rounded bg-studio-bg px-1.5 py-0.5 text-sm text-studio-strong outline-none ring-1 ring-studio-accent/50"
                    />
                  </div>
                ) : (
                  <div
                    onClick={() => onSelect(nb.id)}
                    className={`group flex cursor-default items-center gap-2.5 rounded-lg px-2.5 py-2 ${isActive ? 'bg-studio-card' : 'hover:bg-studio-card/70'}`}
                  >
                    <BookText className={`h-4 w-4 shrink-0 ${isActive ? 'text-studio-accent-fg' : 'text-studio-muted'}`} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm text-studio-strong">{nb.title}</div>
                      <div className="text-2xs text-studio-muted">
                        Edited {new Date(nb.updatedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}
                      </div>
                    </div>
                    {isActive && <Check className="h-4 w-4 shrink-0 text-studio-accent-fg group-hover:hidden" />}
                    <div className="hidden shrink-0 items-center group-hover:flex" onClick={(e) => e.stopPropagation()}>
                      <IconButton label="Rename" onClick={() => { setRenaming(nb.id); setRenameValue(nb.title); }}>
                        <Pencil className="h-3.5 w-3.5" />
                      </IconButton>
                      {!isActive && (
                        <IconButton
                          label={armed === nb.id ? 'Click again to delete everything in it' : 'Delete notebook'}
                          tone="danger"
                          className={armed === nb.id ? '!bg-red-500/15 !text-red-400' : ''}
                          onClick={() => {
                            if (armed === nb.id) { setArmed(null); onDelete(nb.id); }
                            else { setArmed(nb.id); window.setTimeout(() => setArmed((a) => (a === nb.id ? null : a)), 3000); }
                          }}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </IconButton>
                      )}
                    </div>
                  </div>
                )}
              </li>
            );
          })}
          {filtered.length === 0 && <li className="px-3 py-3 text-xs text-studio-muted">No notebooks match “{query}”.</li>}
        </ul>

        <div className="border-t border-studio-border p-1.5">
          {creating ? (
            <div className="flex items-center gap-2 rounded-lg px-2.5 py-1.5">
              <Plus className="h-4 w-4 text-studio-muted" />
              <input
                autoFocus
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') create();
                  if (e.key === 'Escape') { e.stopPropagation(); setCreating(false); }
                }}
                placeholder="Notebook name"
                className="flex-1 bg-transparent text-sm text-studio-strong outline-none placeholder:text-studio-muted"
              />
              <button onClick={create} disabled={!newTitle.trim()} className="rounded-md bg-studio-accent px-2.5 py-1 text-xs font-medium text-white disabled:opacity-40">
                Create
              </button>
            </div>
          ) : (
            <button
              onClick={() => { setCreating(true); setNewTitle(query); }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-sm text-studio-text hover:bg-studio-card/70"
            >
              <Plus className="h-4 w-4 text-studio-muted" />
              New notebook
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
