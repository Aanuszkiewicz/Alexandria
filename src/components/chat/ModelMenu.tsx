import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Loader2 } from 'lucide-react';
import { EngineStatus, ModelOption } from '../../types';
import { api } from '../../services/tauri';
import { Tip } from '../common/Tooltip';

/** Switch between downloaded models from the composer. Applies to every chat at once. */
export const ModelMenu: React.FC<{ engine: EngineStatus; onOpenModels: () => void }> = ({ engine, onOpenModels }) => {
  const [open, setOpen] = useState(false);
  const [models, setModels] = useState<ModelOption[]>([]);
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    api.listModels().then((all) => setModels(all.filter((m) => m.isDownloaded)));
    const onDown = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);

  const use = async (m: ModelOption) => {
    try {
      if (!m.isActive) await api.switchModel(m.id);
      setOpen(false);
    } catch (e) {
      setError(String(e));
    }
  };

  const loading = engine.state === 'loading' || engine.state === 'idle';
  return (
    <div ref={ref} className="relative min-w-0">
      <Tip label={loading ? 'Loading into memory' : 'Model for all chats'} side="top">
        <button
          onClick={() => setOpen((o) => !o)}
          aria-label="Switch model"
          className="flex h-6 min-w-0 max-w-[130px] items-center gap-1 rounded-md px-1.5 text-2xs text-studio-muted hover:bg-studio-card hover:text-studio-text"
        >
          {loading && <Loader2 className="h-3 w-3 shrink-0 animate-spin" />}
          <span className="truncate">{engine.modelName ?? 'No model'}</span>
          <ChevronDown className="h-3 w-3 shrink-0" />
        </button>
      </Tip>
      {open && (
        <div className="absolute bottom-8 left-0 z-40 w-60 rounded-lg border border-studio-border bg-studio-panel p-1 shadow-pop animate-pop">
          {models.map((m) => (
            <button key={m.id} onClick={() => use(m)} className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-studio-text hover:bg-studio-card">
              <span className="min-w-0 flex-1 truncate">{m.name}</span>
              {m.isActive && <Check className="h-3.5 w-3.5 shrink-0 text-studio-accent-fg" />}
            </button>
          ))}
          {error && <p className="px-2 py-1 text-2xs text-red-400">{error}</p>}
          <button onClick={() => { setOpen(false); onOpenModels(); }} className="mt-0.5 w-full rounded-md border-t border-studio-border-subtle px-2 py-1.5 text-left text-2xs text-studio-muted hover:bg-studio-card hover:text-studio-strong">
            All models…
          </button>
        </div>
      )}
    </div>
  );
};
