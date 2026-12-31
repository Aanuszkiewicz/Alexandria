import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Loader2, Pencil, Search, Trash2 } from 'lucide-react';
import { ChatSummary, NotebookSummary } from '../../types';
import { chatStore, useChats } from '../../lib/chatStore';

interface ChatSwitcherProps {
  notebookId: string;
  notebooks: NotebookSummary[];
  onSelect: (chat: ChatSummary) => void;
  onClose: () => void;
}

/** Find and open any chat in any notebook: type to filter, arrows and Enter to open. */
export const ChatSwitcher: React.FC<ChatSwitcherProps> = ({ notebookId, notebooks, onSelect, onClose }) => {
  const summaries = useChats((s) => s.summaries);
  const running = useChats((s) => s.running);
  const unread = useChats((s) => s.unread);
  const activeId = useChats((s) => s.activeId);
  const [query, setQuery] = useState('');
  const [highlight, setHighlight] = useState(0);
  const [armed, setArmed] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const titles = useMemo(() => new Map(notebooks.map((n) => [n.id, n.title])), [notebooks]);
  const { here, elsewhere } = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const match = (s: ChatSummary) => {
      const text = `${s.title} ${titles.get(s.notebookId) ?? ''}`.toLowerCase();
      return words.every((w) => text.includes(w));
    };
    const all = summaries.filter((s) => titles.has(s.notebookId) && match(s));
    return { here: all.filter((s) => s.notebookId === notebookId), elsewhere: all.filter((s) => s.notebookId !== notebookId) };
  }, [summaries, query, titles, notebookId]);
  const rows = [...here, ...elsewhere];
  const at = Math.min(highlight, rows.length - 1);

  useEffect(() => { chatStore.refreshSummaries(); }, []);
  useEffect(() => {
    const onDown = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [onClose]);
  useEffect(() => { listRef.current?.querySelector('[data-highlight="true"]')?.scrollIntoView({ block: 'nearest' }); }, [at]);

  const remove = (id: string) => {
    if (armed === id) { chatStore.remove(id); return; }
    setArmed(id);
    window.setTimeout(() => setArmed((a) => (a === id ? null : a)), 3000);
  };

  const row = (s: ChatSummary, i: number) => (
    <div
      key={s.id}
      data-highlight={i === at}
      onMouseMove={() => setHighlight(i)}
      onClick={() => renaming !== s.id && onSelect(s)}
      className={`group flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-xs ${i === at ? 'bg-studio-card text-studio-strong' : 'text-studio-text'}`}
    >
      <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center">
        {running[s.id] ? <Loader2 className="h-3 w-3 animate-spin text-studio-muted" />
          : unread[s.id] ? <span className="h-1.5 w-1.5 rounded-full bg-studio-accent" aria-label="New answer" />
            : s.id === activeId ? <Check className="h-3 w-3 text-studio-accent-fg" /> : null}
      </span>
      {renaming === s.id ? (
        <input
          autoFocus
          defaultValue={s.title}
          onFocus={(e) => e.currentTarget.select()}
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter') e.currentTarget.blur();
            if (e.key === 'Escape') { e.currentTarget.value = s.title; e.currentTarget.blur(); }
          }}
          onBlur={(e) => { setRenaming(null); if (e.currentTarget.value.trim() !== s.title) chatStore.rename(s.id, e.currentTarget.value); }}
          className="min-w-0 flex-1 rounded bg-studio-bg px-1 text-studio-strong outline-none ring-1 ring-studio-accent/50"
        />
      ) : (
        <span className="min-w-0 flex-1 truncate">
          {s.title}
          {s.notebookId !== notebookId && <span className="text-studio-muted"> · {titles.get(s.notebookId)}</span>}
        </span>
      )}
      <span className="shrink-0 text-2xs text-studio-muted group-hover:hidden">{relativeTime(s.updatedAt)}</span>
      <span className="hidden shrink-0 items-center gap-0.5 group-hover:flex">
        <button onClick={(e) => { e.stopPropagation(); setRenaming(s.id); }} className="rounded p-0.5 text-studio-muted hover:text-studio-strong" aria-label="Rename chat" title="Rename">
          <Pencil className="h-3.5 w-3.5" />
        </button>
        <button
          onClick={(e) => { e.stopPropagation(); remove(s.id); }}
          className={`rounded p-0.5 ${armed === s.id ? 'text-red-400' : 'text-studio-muted hover:text-red-400'}`}
          aria-label="Delete chat"
          title={armed === s.id ? 'Click again to delete' : 'Delete chat'}
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </span>
    </div>
  );

  return (
    <div ref={ref} className="absolute left-0 top-9 z-40 w-[360px] rounded-lg border border-studio-border bg-studio-panel shadow-pop animate-pop">
      <div className="flex items-center gap-2 border-b border-studio-border px-2.5 py-2">
        <Search className="h-3.5 w-3.5 shrink-0 text-studio-muted" />
        <input
          autoFocus
          value={query}
          onChange={(e) => { setQuery(e.target.value); setHighlight(0); }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setHighlight(Math.min(at + 1, rows.length - 1)); }
            if (e.key === 'ArrowUp') { e.preventDefault(); setHighlight(Math.max(at - 1, 0)); }
            if (e.key === 'Enter' && rows[at]) { e.preventDefault(); onSelect(rows[at]); }
            if (e.key === 'Escape') { e.preventDefault(); onClose(); }
          }}
          placeholder="Find a chat in any notebook"
          className="w-full bg-transparent text-xs text-studio-strong outline-none placeholder:text-studio-muted"
        />
      </div>
      <div ref={listRef} className="max-h-80 overflow-y-auto p-1">
        {rows.length === 0 && <p className="px-2 py-3 text-center text-2xs text-studio-muted">{query ? 'No matching chats' : 'No chats yet'}</p>}
        {here.map((s, i) => row(s, i))}
        {elsewhere.length > 0 && <div className="px-2 pb-1 pt-2 text-2xs font-semibold uppercase tracking-wide text-studio-muted">Other notebooks</div>}
        {elsewhere.map((s, i) => row(s, here.length + i))}
      </div>
    </div>
  );
};

function relativeTime(ts: number): string {
  const s = (Date.now() - ts) / 1000;
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 604800) return `${Math.floor(s / 86400)}d`;
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
