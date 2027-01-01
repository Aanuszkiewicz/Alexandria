import React, { useCallback, useEffect, useState } from 'react';
import { Check, Download, Library, Loader2, Trash2 } from 'lucide-react';
import { LibraryOption, LibraryStatus } from '../../types';
import { api } from '../../services/tauri';
import { IconButton } from '../common/Tooltip';

const BUSY = ['downloading', 'verifying', 'unpacking'];
const gb = (b: number) => `${(b / 1e9).toFixed(1)} GB`;

/** Choose which library answers draw on, for every notebook and chat. */
export const LibraryTab: React.FC<{ onChanged: () => void }> = ({ onChanged }) => {
  const [status, setStatus] = useState<LibraryStatus | null>(null);
  const [working, setWorking] = useState<string | null>(null);
  const [armed, setArmed] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => setStatus(await api.getLibraryStatus()), []);
  useEffect(() => { refresh(); }, [refresh]);

  const installing = !!status && BUSY.includes(status.stage);
  useEffect(() => {
    if (!installing) return;
    const t = window.setInterval(refresh, 800);
    return () => { window.clearInterval(t); onChanged(); };
  }, [installing, refresh, onChanged]);

  const act = async (id: string, fn: () => Promise<unknown>) => {
    setError(null);
    setWorking(id);
    try { await fn(); } catch (e) { setError(String(e)); }
    await refresh();
    setWorking(null);
    onChanged();
  };

  const remove = (l: LibraryOption) => {
    if (armed === l.id) { setArmed(null); act(l.id, () => api.deleteLibrary(l.id)); return; }
    setArmed(l.id);
    window.setTimeout(() => setArmed((a) => (a === l.id ? null : a)), 3000);
  };

  if (!status) return <div className="flex h-full items-center justify-center text-studio-muted"><Loader2 className="h-5 w-5 animate-spin" /></div>;

  return (
    <>
      <p className="mb-3 px-1 text-xs text-studio-muted">Answers draw on one library at a time, plus the documents you add to a notebook.</p>
      {error && <p className="mb-3 rounded-lg border border-red-500/25 bg-red-500/5 px-3 py-2 text-xs text-studio-text">{error}</p>}
      <ul className="divide-y divide-studio-border-subtle rounded-xl border border-studio-border">
        {status.options.map((l) => {
          const mine = status.installingId === l.id;
          const busy = mine && installing;
          const pct = status.bytesTotal ? (status.bytesDone / status.bytesTotal) * 100 : 0;
          const note = l.problem ?? (mine && status.stage === 'error' ? status.error : undefined);
          return (
            <li key={l.id} className="flex items-center gap-3 px-3.5 py-3">
              <Library className="h-4 w-4 shrink-0 text-studio-muted" />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13px] font-medium text-studio-strong">{l.title}</div>
                <div className="mt-0.5 text-2xs text-studio-muted">
                  {l.description}{l.passages ? ` · ${l.passages.toLocaleString()} passages` : ''}
                </div>
                {note && <p className="mt-1 text-2xs text-red-400">{note}</p>}
                {busy && (
                  <div className="mt-2 flex items-center gap-2 text-2xs text-studio-muted">
                    {status.stage === 'downloading' ? (
                      <>
                        <div className="h-1 flex-1 overflow-hidden rounded-full bg-studio-card"><div className="h-full rounded-full bg-studio-accent transition-all" style={{ width: `${pct}%` }} /></div>
                        <span className="w-8 text-right tabular-nums">{Math.round(pct)}%</span>
                      </>
                    ) : status.stage === 'verifying' ? 'Checking…' : 'Installing…'}
                  </div>
                )}
              </div>
              <div className="flex shrink-0 items-center justify-end gap-1">
                {l.isActive ? (
                  <span className="flex items-center gap-1 text-xs font-medium text-emerald-400"><Check className="h-3.5 w-3.5" /> In use</span>
                ) : working === l.id ? (
                  <Loader2 className="h-4 w-4 animate-spin text-studio-muted" />
                ) : busy ? (
                  <button onClick={() => api.cancelLibraryInstall()} className="rounded-md px-2 py-1 text-xs text-studio-muted hover:bg-studio-card hover:text-studio-strong">Pause</button>
                ) : l.isInstalled && !l.problem ? (
                  <>
                    {l.canDelete && (
                      <IconButton label={armed === l.id ? 'Click again to delete' : 'Delete from disk'} tone="danger" onClick={() => remove(l)} className={armed === l.id ? '!bg-red-500/15 !text-red-400' : ''}>
                        <Trash2 className="h-3.5 w-3.5" />
                      </IconButton>
                    )}
                    <button onClick={() => act(l.id, () => api.selectLibrary(l.id))} className="rounded-md bg-studio-card px-2.5 py-1 text-xs font-medium text-studio-strong hover:bg-studio-border">Use</button>
                  </>
                ) : l.isAvailable ? (
                  <button
                    onClick={() => act(l.id, () => api.installLibrary(l.id))}
                    disabled={installing}
                    className="flex items-center gap-1 rounded-md border border-studio-border px-2 py-1 text-xs text-studio-text hover:border-studio-accent/50 hover:text-studio-strong disabled:opacity-40"
                  >
                    <Download className="h-3.5 w-3.5" /> Get{l.bytes ? ` · ${gb(l.bytes)}` : ''}
                  </button>
                ) : (
                  <span className="text-2xs text-studio-muted">{l.comingSoon ? 'Coming soon' : 'Not available yet'}</span>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
};
