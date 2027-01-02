import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Brain, Check, Circle, Cpu, Download, HardDrive, Library, Loader2, MemoryStick, RefreshCw, Search, Server, Star, Trash2, X } from 'lucide-react';
import { EngineStatus, HardwareProfile, ModelOption, RunnerInfo, SearchModelsStatus } from '../../types';
import { api } from '../../services/tauri';
import { IconButton, Tip } from '../common/Tooltip';
import { confirmDelete } from '../common/ConfirmDialog';
import { AnswerSettings } from './AnswerSettings';
import { DisplaySettings } from './DisplaySettings';
import { LibraryTab } from './LibraryTab';
import { ReportProblem } from './ReportProblem';
import { UpdateSettings } from './UpdateSettings';

export type SettingsTab = 'models' | 'library' | 'system';

interface ProfileModalProps {
  /** The open tab, or null when closed. */
  tab: SettingsTab | null;
  onTabChange: (t: SettingsTab) => void;
  onLibraryChanged: () => void;
  onClose: () => void;
  profile: HardwareProfile | null;
  engine: EngineStatus;
  onEngineChange: (s: EngineStatus) => void;
  corpusPassages: number;
  onRefreshProfile: () => Promise<void>;
}

type Fit = 'good' | 'tight' | 'no';

function fitFor(m: ModelOption, totalRam: number): Fit {
  if (totalRam >= m.minRamGb) return 'good';
  if (totalRam >= m.sizeGb + 5) return 'tight';
  return 'no';
}

export const ProfileModal: React.FC<ProfileModalProps> = ({ tab, onTabChange, onLibraryChanged, onClose, profile, engine, onEngineChange, corpusPassages, onRefreshProfile }) => {
  const isOpen = tab !== null;
  const [models, setModels] = useState<ModelOption[]>([]);
  const [runners, setRunners] = useState<RunnerInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState<SearchModelsStatus | null>(null);

  const refresh = useCallback(async () => {
    const [m, st, sm] = await Promise.all([api.listModels(), api.getEngineStatus(), api.getSearchModelsStatus()]);
    setModels(m);
    onEngineChange(st);
    setSearch(sm);
  }, [onEngineChange]);

  useEffect(() => {
    if (!isOpen) return;
    setLoading(true);
    setError(null);
    refresh().finally(() => setLoading(false));
  }, [isOpen, refresh]);

  // Live progress while downloading or loading a model.
  const busy = models.some((m) => m.isDownloading) || engine.state === 'loading' || !!search?.isInstalling;
  useEffect(() => {
    if (!isOpen || !busy) return;
    const t = window.setInterval(refresh, 900);
    return () => window.clearInterval(t);
  }, [isOpen, busy, refresh]);

  useEffect(() => {
    if (!isOpen || tab !== 'system') return;
    api.checkRunners().then(setRunners);
  }, [isOpen, tab]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  const totalRam = profile?.totalRamGb ?? 16;

  const groups = useMemo(() => {
    const current = models.filter((m) => !m.legacy);
    const order = (a: ModelOption, b: ModelOption) => a.sizeGb - b.sizeGb;
    return [
      { title: 'Recommended for this Mac', items: current.filter((m) => m.isRecommended) },
      { title: 'Also fits', items: current.filter((m) => !m.isRecommended && fitFor(m, totalRam) !== 'no').sort(order) },
      { title: 'Needs more memory', items: current.filter((m) => !m.isRecommended && fitFor(m, totalRam) === 'no').sort(order) },
      { title: 'Older models on disk', items: models.filter((m) => m.legacy) },
    ].filter((g) => g.items.length);
  }, [models, totalRam]);

  if (!isOpen) return null;

  const act = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(String(e));
    }
    await refresh();
  };

  const remove = async (m: ModelOption) => {
    const detail = `This frees ${m.sizeGb.toFixed(1)} GB. ${m.legacy ? 'Older models may not be available to download again.' : 'You can download it again later.'}`;
    if (await confirmDelete(`Delete ${m.name} from this Mac?`, detail)) act(() => api.deleteModel(m.id));
  };

  return (
    <div className="fixed inset-0 z-[500] flex items-center justify-center bg-black/50 p-6 backdrop-blur-sm" onMouseDown={onClose}>
      <div
        onMouseDown={(e) => e.stopPropagation()}
        className="flex h-[640px] max-h-full w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-studio-border bg-studio-panel shadow-pop animate-pop"
      >
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-studio-border px-4">
          <div className="flex items-center gap-1">
            {(['models', 'library', 'system'] as const).map((t) => (
              <button
                key={t}
                onClick={() => onTabChange(t)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium ${tab === t ? 'bg-studio-card text-studio-strong' : 'text-studio-muted hover:text-studio-text'}`}
              >
                {{ models: 'Models', library: 'Library', system: 'System' }[t]}
              </button>
            ))}
          </div>
          <IconButton label="Close" kbd="Esc" onClick={onClose}>
            <X className="h-4 w-4" />
          </IconButton>
        </div>

        <div className="flex-1 overflow-y-auto p-4">
          {tab === 'library' ? (
            <LibraryTab onChanged={onLibraryChanged} />
          ) : loading ? (
            <div className="flex h-full items-center justify-center text-studio-muted">
              <Loader2 className="h-5 w-5 animate-spin" />
            </div>
          ) : tab === 'models' ? (
            <>
              <ActiveEngine engine={engine} />
              {search && <SearchModelsCard status={search} onInstall={() => act(() => api.installSearchModels())} />}
              {error && <p className="mb-3 rounded-lg border border-red-500/25 bg-red-500/5 px-3 py-2 text-xs text-studio-text">{error}</p>}
              {groups.map((g) => (
                <div key={g.title} className="mb-5">
                  <h3 className="mb-1.5 px-1 text-2xs font-semibold uppercase tracking-wide text-studio-muted">{g.title}</h3>
                  <ul className="divide-y divide-studio-border-subtle rounded-xl border border-studio-border">
                    {g.items.map((m) => (
                      <ModelRow
                        key={m.id}
                        model={m}
                        fit={fitFor(m, totalRam)}
                        totalRam={totalRam}
                        engine={engine}
                        onDownload={() => act(() => api.downloadModel(m.id))}
                        onCancel={() => act(() => api.cancelModelDownload(m.id))}
                        onUse={() => act(() => api.switchModel(m.id))}
                        onDelete={() => remove(m)}
                      />
                    ))}
                  </ul>
                </div>
              ))}
              <p className="px-1 text-2xs text-studio-muted">Downloads come from Hugging Face. After that, everything runs offline on this Mac.</p>
            </>
          ) : (
            <SystemTab profile={profile} runners={runners} corpusPassages={corpusPassages} onRefresh={async () => { await onRefreshProfile(); setRunners(await api.checkRunners()); }} />
          )}
        </div>
      </div>
    </div>
  );
};

const SearchModelsCard: React.FC<{ status: SearchModelsStatus; onInstall: () => void }> = ({ status: s, onInstall }) => {
  const installed = s.embedderInstalled && s.rerankerInstalled;
  const sizeMb = Math.round(s.totalBytes / 1_000_000);
  const detail = s.isInstalling
    ? 'Downloading…'
    : s.error
      ? s.error
      : !installed
        ? `Finds passages that match what you mean, not just the words you type. One-time ${sizeMb} MB download.`
        : s.semanticSearchActive
          ? 'On. Answers draw on passages that match your meaning.'
          : 'Installed. This library was built without it, so search matches keywords only.';
  return (
    <div className="mb-5 flex items-center gap-3 rounded-xl border border-studio-border px-3.5 py-3">
      <Search className="h-4 w-4 shrink-0 text-studio-muted" />
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium text-studio-strong">Search by meaning</div>
        <div className={`text-2xs ${s.error && !s.isInstalling ? 'text-red-400' : 'text-studio-muted'}`}>{detail}</div>
        {s.isInstalling && (
          <div className="mt-1.5 flex items-center gap-2">
            <div className="h-1 flex-1 overflow-hidden rounded-full bg-studio-card">
              <div className="h-full rounded-full bg-studio-accent transition-all" style={{ width: `${s.progressPct}%` }} />
            </div>
            <span className="w-8 text-right text-2xs tabular-nums text-studio-muted">{Math.round(s.progressPct)}%</span>
          </div>
        )}
      </div>
      {s.isInstalling ? (
        <Loader2 className="h-4 w-4 animate-spin text-studio-muted" />
      ) : installed ? (
        <Check className="h-4 w-4 text-emerald-400" />
      ) : (
        <button
          onClick={onInstall}
          className="flex items-center gap-1 rounded-md border border-studio-border px-2 py-1 text-xs text-studio-text hover:border-studio-accent/50 hover:text-studio-strong"
        >
          <Download className="h-3.5 w-3.5" /> Get
        </button>
      )}
    </div>
  );
};

const ActiveEngine: React.FC<{ engine: EngineStatus }> = ({ engine }) => {
  const label: Record<string, string> = {
    ready: 'Ready',
    external: `Using ${engine.runner}`,
    loading: 'Loading into memory…',
    idle: 'Starting…',
    no_model: 'No model installed',
    error: 'Failed to start',
  };
  const color = engine.state === 'ready' || engine.state === 'external' ? 'text-emerald-400' : engine.state === 'loading' || engine.state === 'idle' ? 'text-amber-400' : 'text-red-400';
  return (
    <div className="mb-5 flex items-center gap-3 rounded-xl bg-studio-card/60 px-3.5 py-3">
      {engine.state === 'loading' ? <Loader2 className="h-4 w-4 animate-spin text-amber-400" /> : <Circle className={`h-2.5 w-2.5 fill-current ${color}`} />}
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium text-studio-strong">{engine.modelName ?? 'No model'}</div>
        <div className="truncate text-2xs text-studio-muted">{engine.state === 'error' ? engine.error : label[engine.state]}</div>
      </div>
      {engine.contextWindow && (
        <Tip label="How much text the model can read at once">
          <span className="text-2xs text-studio-muted">{Math.round(engine.contextWindow / 1024)}k context</span>
        </Tip>
      )}
    </div>
  );
};

const ModelRow: React.FC<{
  model: ModelOption; fit: Fit; totalRam: number; engine: EngineStatus;
  onDownload: () => void; onCancel: () => void; onUse: () => void; onDelete: () => void;
}> = ({ model: m, fit, totalRam, engine, onDownload, onCancel, onUse, onDelete }) => {
  const loadingThis = engine.state === 'loading' && engine.modelId === m.id;
  const fitTip =
    fit === 'good' ? `Needs ~${m.minRamGb} GB memory. This Mac has ${Math.round(totalRam)} GB.`
      : fit === 'tight' ? `Wants ~${m.minRamGb} GB; this Mac has ${Math.round(totalRam)} GB. May be slow.`
        : `Needs ~${m.minRamGb} GB memory. This Mac has ${Math.round(totalRam)} GB.`;

  return (
    <li className={`flex items-center gap-3 px-3.5 py-3 ${fit === 'no' && !m.isDownloaded ? 'opacity-55' : ''}`}>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="truncate text-[13px] font-medium text-studio-strong">{m.name}</span>
          {m.isRecommended && <Star className="h-3 w-3 shrink-0 fill-current text-amber-400" />}
        </div>
        <div className="mt-0.5 flex items-center gap-2 text-2xs text-studio-muted">
          <span className="truncate">{m.bestFor}</span>
        </div>
        {m.isDownloading && (
          <div className="mt-2 flex items-center gap-2">
            <div className="h-1 flex-1 overflow-hidden rounded-full bg-studio-card">
              <div className="h-full rounded-full bg-studio-accent transition-all" style={{ width: `${m.downloadProgressPct ?? 0}%` }} />
            </div>
            <span className="w-8 text-right text-2xs tabular-nums text-studio-muted">{Math.round(m.downloadProgressPct ?? 0)}%</span>
          </div>
        )}
        {m.downloadError && !m.isDownloading && <p className="mt-1 text-2xs text-red-400">{m.downloadError}</p>}
      </div>

      <div className="flex shrink-0 items-center gap-2.5 text-2xs text-studio-muted">
        {m.reasoning !== 'none' && (
          <Tip label={m.reasoning === 'always' ? 'Always reasons before answering' : 'Can think step by step (toggle in chat)'}>
            <Brain className="h-3.5 w-3.5" />
          </Tip>
        )}
        <Tip label={fitTip}>
          <span className="flex items-center gap-1">
            <MemoryStick className={`h-3.5 w-3.5 ${fit === 'good' ? 'text-emerald-400' : fit === 'tight' ? 'text-amber-400' : 'text-red-400'}`} />
            {m.minRamGb} GB
          </span>
        </Tip>
        <Tip label="Download size">
          <span className="flex w-14 items-center gap-1 tabular-nums">
            <HardDrive className="h-3.5 w-3.5" />
            {m.sizeGb.toFixed(1)}G
          </span>
        </Tip>
      </div>

      <div className="flex w-[104px] shrink-0 items-center justify-end gap-1">
        {m.isActive ? (
          loadingThis ? (
            <span className="flex items-center gap-1 text-xs text-studio-muted"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading</span>
          ) : (
            <span className="flex items-center gap-1 text-xs font-medium text-emerald-400"><Check className="h-3.5 w-3.5" /> In use</span>
          )
        ) : m.isDownloading ? (
          <button onClick={onCancel} className="rounded-md px-2 py-1 text-xs text-studio-muted hover:bg-studio-card hover:text-studio-strong">Cancel</button>
        ) : m.isDownloaded ? (
          <>
            <IconButton label="Delete from disk" tone="danger" onClick={onDelete}>
              <Trash2 className="h-3.5 w-3.5" />
            </IconButton>
            <button onClick={onUse} className="rounded-md bg-studio-card px-2.5 py-1 text-xs font-medium text-studio-strong hover:bg-studio-border">Use</button>
          </>
        ) : (
          <button
            onClick={onDownload}
            className="flex items-center gap-1 rounded-md border border-studio-border px-2 py-1 text-xs text-studio-text hover:border-studio-accent/50 hover:text-studio-strong"
          >
            <Download className="h-3.5 w-3.5" /> Get
          </button>
        )}
      </div>
    </li>
  );
};

const SystemTab: React.FC<{ profile: HardwareProfile | null; runners: RunnerInfo[]; corpusPassages: number; onRefresh: () => Promise<void> }> = ({
  profile, runners, corpusPassages, onRefresh,
}) => {
  const [refreshing, setRefreshing] = useState(false);
  const stats = [
    { icon: <Cpu className="h-4 w-4" />, label: 'Chip', value: profile?.chipName ?? '—', sub: profile ? `${profile.cpuCores} cores · ${profile.accelerator}` : '' },
    { icon: <MemoryStick className="h-4 w-4" />, label: 'Memory', value: profile ? `${Math.round(profile.totalRamGb)} GB` : '—', sub: '' },
    { icon: <Library className="h-4 w-4" />, label: 'Library', value: corpusPassages.toLocaleString(), sub: 'indexed passages' },
  ];
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-3 gap-2">
        {stats.map((s) => (
          <div key={s.label} className="rounded-xl bg-studio-card/60 p-3">
            <div className="mb-2 flex items-center gap-1.5 text-2xs text-studio-muted">{s.icon}{s.label}</div>
            <div className="truncate text-sm font-semibold text-studio-strong">{s.value}</div>
            <div className="truncate text-2xs text-studio-muted">{s.sub}</div>
          </div>
        ))}
      </div>

      <div>
        <div className="mb-1.5 flex items-center justify-between px-1">
          <h3 className="text-2xs font-semibold uppercase tracking-wide text-studio-muted">Model runners on this Mac</h3>
          <IconButton
            label="Re-check"
            onClick={async () => { setRefreshing(true); await onRefresh(); setRefreshing(false); }}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          </IconButton>
        </div>
        <ul className="divide-y divide-studio-border-subtle rounded-xl border border-studio-border">
          {runners.map((r) => (
            <li key={r.name} className="flex items-center gap-3 px-3.5 py-2.5">
              <Server className="h-4 w-4 text-studio-muted" />
              <div className="min-w-0 flex-1">
                <div className="text-xs font-medium text-studio-strong">{r.name}</div>
                <div className="truncate text-2xs text-studio-muted">{r.isOnline ? r.activeModel ?? 'Running' : 'Not running'}</div>
              </div>
              <Circle className={`h-2 w-2 fill-current ${r.isOnline ? 'text-emerald-400' : 'text-studio-border'}`} />
            </li>
          ))}
        </ul>
        <p className="mt-2 px-1 text-2xs text-studio-muted">
          The built-in runner is used whenever a model is installed. Ollama or LM Studio are used only as a fallback.
        </p>
      </div>

      <AnswerSettings />
      <DisplaySettings />
      <UpdateSettings />
      <ReportProblem />
    </div>
  );
};
