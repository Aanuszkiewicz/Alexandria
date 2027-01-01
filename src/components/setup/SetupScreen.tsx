import React, { useCallback, useEffect, useState } from 'react';
import { Brain, Check, Download, Library, Loader2, Pause, Search, X } from 'lucide-react';
import { HardwareProfile, LibraryStatus, ModelOption, SearchModelsStatus } from '../../types';
import { api } from '../../services/tauri';
import { IconButton } from '../common/Tooltip';

export interface SetupState {
  library: LibraryStatus;
  search: SearchModelsStatus;
  models: ModelOption[];
}

export async function loadSetupState(): Promise<SetupState> {
  const [library, search, models] = await Promise.all([api.getLibraryStatus(), api.getSearchModelsStatus(), api.listModels()]);
  return { library, search, models };
}

/** True when something the app needs is missing: library, search models, or a chat model. */
export function needsSetup(s: SetupState): boolean {
  const searchReady = s.search.embedderInstalled && s.search.rerankerInstalled;
  return !s.library.installed || !searchReady || !s.models.some((m) => m.isDownloaded);
}

const GB = 1e9;
const fmtGb = (bytes: number) => (bytes >= 0.95 * GB ? `${(bytes / GB).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`);

const libraryBusy = (l: LibraryStatus) => ['downloading', 'verifying', 'unpacking'].includes(l.stage);

interface SetupScreenProps {
  profile: HardwareProfile | null;
  onClose: () => void;
  /** Open the full model picker. */
  onChooseModel: () => void;
  /** Called when everything is installed, so the app can reload its library state. */
  onReady: () => void;
}

export const SetupScreen: React.FC<SetupScreenProps> = ({ profile, onClose, onChooseModel, onReady }) => {
  const [state, setState] = useState<SetupState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [chosenModel, setChosenModel] = useState<string | null>(null);
  const [chosenLibrary, setChosenLibrary] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const s = await loadSetupState();
    setState(s);
    return s;
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  const busy = !!state && (libraryBusy(state.library) || state.search.isInstalling || state.models.some((m) => m.isDownloading));
  useEffect(() => {
    if (!busy) return;
    const t = window.setInterval(async () => {
      const s = await refresh();
      if (!needsSetup(s)) onReady();
    }, 800);
    return () => window.clearInterval(t);
  }, [busy, refresh, onReady]);

  if (!state) {
    return (
      <Shell onClose={onClose}>
        <div className="flex h-40 items-center justify-center text-studio-muted"><Loader2 className="h-5 w-5 animate-spin" /></div>
      </Shell>
    );
  }

  const { library, search, models } = state;
  const installedModel = models.find((m) => m.isActive && m.isDownloaded) ?? models.find((m) => m.isDownloaded);
  const downloading = models.find((m) => m.isDownloading);
  const model = installedModel ?? downloading ?? models.find((m) => m.id === chosenModel) ?? models.find((m) => m.isRecommended && !m.legacy) ?? models.find((m) => !m.legacy);
  const searchReady = search.embedderInstalled && search.rerankerInstalled;

  const totalRam = profile?.totalRamGb ?? 16;
  const modelChoices = models.filter((m) => !m.legacy && m.minRamGb <= totalRam);
  const libraryChoices = library.options.filter((l) => l.isAvailable);
  const lib = libraryChoices.find((l) => l.id === chosenLibrary) ?? libraryChoices.find((l) => l.id === library.availableId) ?? libraryChoices[0];
  const bundled = library.availableBundled && (!lib || lib.id === library.availableId);
  const libSize = lib?.bytes ?? library.availableBytes;

  // A library shipped inside the app installs without downloading.
  const libBytes = library.installed || bundled ? 0 : libSize;
  const libUnpack = library.installed ? 0 : libSize;
  const searchBytes = searchReady ? 0 : search.totalBytes;
  const modelBytes = model && !model.isDownloaded ? model.sizeGb * GB : 0;
  const totalBytes = libBytes + searchBytes + modelBytes;
  // The library is unpacked into the data folder (and a download needs room for its archive too).
  const needBytes = totalBytes + libUnpack;
  const lowDisk = library.freeDiskBytes !== undefined && library.freeDiskBytes < needBytes + GB;
  const ready = !needsSetup(state);
  const canStart = !busy && !ready && !lowDisk && (library.installed || !!lib);

  const startAll = async () => {
    setError(null);
    try {
      if (!library.installed && !libraryBusy(library)) await api.installLibrary(lib?.id);
      if (!searchReady && !search.isInstalling) await api.installSearchModels();
      if (model && !model.isDownloaded && !model.isDownloading) await api.downloadModel(model.id);
    } catch (e) {
      setError(String(e));
    }
    await refresh();
  };

  const pauseAll = async () => {
    await api.cancelLibraryInstall();
    if (search.isInstalling) await api.pauseSearchModels();
    if (model?.isDownloading) await api.cancelModelDownload(model.id, true);
    await refresh();
  };

  return (
    <Shell onClose={onClose}>
      <p className="mb-1 text-xs font-medium text-studio-accent">Own your library.</p>
      <h1 className="text-lg font-semibold text-studio-strong">{ready ? 'Alexandria is ready' : 'Set up Alexandria'}</h1>
      <p className="mt-1 text-xs text-studio-muted">
        {ready
          ? 'Everything runs on this Mac from here on.'
          : 'A one-time download. After this, everything runs offline on this Mac.'}
      </p>

      <ul className="mt-5 divide-y divide-studio-border-subtle rounded-xl border border-studio-border">
        <Step
          icon={<Library className="h-4 w-4" />}
          title={library.title ?? lib?.title ?? library.availableTitle ?? 'Library'}
          detail={
            library.installed
              ? `${(library.info?.articleCount ?? 0) > 0 ? `${library.info!.articleCount.toLocaleString()} articles · ` : ''}${library.passages.toLocaleString()} passages`
              : lib ? `${bundled ? 'Included with Alexandria · ' : lib.id === library.availableId ? 'Recommended · ' : ''}${lib.description}` : 'Not available for download yet'
          }
          bytes={libBytes}
          done={library.installed}
          progress={libraryBusy(library) ? (library.stage === 'downloading' && library.bytesTotal ? (library.bytesDone / library.bytesTotal) * 100 : undefined) : undefined}
          stageLabel={library.stage === 'verifying' ? 'Checking…' : library.stage === 'unpacking' ? 'Installing…' : undefined}
          error={library.stage === 'error' ? library.error : library.damaged ? `${library.damaged} It will be reinstalled.` : undefined}
          action={!library.installed && !libraryBusy(library) && libraryChoices.length > 1 ? (
            <Choice label="Library" value={lib!.id} onChange={setChosenLibrary} options={libraryChoices.map((l) => ({ id: l.id, name: `${l.title} · ${fmtGb(l.bytes)}` }))} />
          ) : undefined}
        />
        <Step
          icon={<Search className="h-4 w-4" />}
          title="Search by meaning"
          detail="Finds passages that match what you mean, not just your words"
          bytes={searchReady ? 0 : search.totalBytes}
          done={searchReady}
          progress={search.isInstalling ? search.progressPct : undefined}
          error={search.error}
        />
        <Step
          icon={<Brain className="h-4 w-4" />}
          title={model ? model.name : 'Language model'}
          detail={model ? (installedModel ? 'Writes answers from your sources' : `${model.bestFor}${model.isRecommended ? ' · recommended for this Mac' : ''}`) : 'No model available'}
          bytes={modelBytes}
          done={!!installedModel}
          progress={model?.isDownloading ? model.downloadProgressPct ?? 0 : undefined}
          error={model?.downloadError}
          action={!installedModel && !model?.isDownloading ? (
            <span className="flex items-center gap-2">
              <Choice label="Model" value={model?.id ?? ''} onChange={setChosenModel} options={modelChoices.map((m) => ({ id: m.id, name: `${m.name} · ${fmtGb(m.sizeGb * GB)}` }))} />
              <button onClick={onChooseModel} className="text-2xs text-studio-accent-fg hover:underline">Compare</button>
            </span>
          ) : undefined}
        />
      </ul>

      {!ready && (
        <div className="mt-3 flex items-center justify-between px-1 text-2xs text-studio-muted">
          <span>{totalBytes > 0 ? `${fmtGb(totalBytes)} to download` : ''}</span>
          {library.freeDiskBytes !== undefined && (
            <span className={lowDisk ? 'text-red-400' : ''}>
              {fmtGb(library.freeDiskBytes)} free{lowDisk ? ` · needs ${fmtGb(needBytes + GB)}` : ''}
            </span>
          )}
        </div>
      )}

      {error && <p className="mt-3 rounded-lg border border-red-500/25 bg-red-500/5 px-3 py-2 text-xs text-studio-text">{error}</p>}

      <div className="mt-6 flex items-center justify-end gap-2">
        {ready ? (
          <button onClick={onClose} className="rounded-lg bg-studio-accent px-4 py-2 text-sm font-medium text-white hover:opacity-90">Start</button>
        ) : (
          <>
            <button onClick={onClose} className="rounded-lg px-3 py-2 text-xs text-studio-muted hover:text-studio-strong">
              {busy ? 'Continue in background' : 'Not now'}
            </button>
            {busy ? (
              <button onClick={pauseAll} className="flex items-center gap-1.5 rounded-lg border border-studio-border px-3 py-2 text-xs text-studio-text hover:border-studio-accent/50">
                <Pause className="h-3.5 w-3.5" /> Pause
              </button>
            ) : (
              <button
                onClick={startAll}
                disabled={!canStart}
                className="flex items-center gap-1.5 rounded-lg bg-studio-accent px-4 py-2 text-sm font-medium text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Download className="h-4 w-4" /> {library.stage === 'error' || search.error || model?.downloadError ? 'Try again' : totalBytes > 0 ? 'Download' : 'Install'}
              </button>
            )}
          </>
        )}
      </div>
    </Shell>
  );
};

const Shell: React.FC<{ onClose: () => void; children: React.ReactNode }> = ({ onClose, children }) => (
  <div className="fixed inset-0 z-[450] flex items-center justify-center bg-black/50 p-6 backdrop-blur-sm">
    <div className="relative w-full max-w-lg rounded-2xl border border-studio-border bg-studio-panel p-6 shadow-pop animate-pop">
      <div className="absolute right-3 top-3">
        <IconButton label="Close" kbd="Esc" onClick={onClose}><X className="h-4 w-4" /></IconButton>
      </div>
      {children}
    </div>
  </div>
);

const Choice: React.FC<{ label: string; value: string; onChange: (id: string) => void; options: { id: string; name: string }[] }> = ({ label, value, onChange, options }) => (
  <select
    aria-label={label}
    value={value}
    onChange={(e) => onChange(e.target.value)}
    className="max-w-[230px] rounded-md border border-studio-border bg-studio-bg px-1.5 py-0.5 text-2xs text-studio-text outline-none"
  >
    {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
  </select>
);

const Step: React.FC<{
  icon: React.ReactNode;
  title: string;
  detail: string;
  bytes: number;
  done: boolean;
  /** 0–100 while running; undefined when idle. */
  progress?: number;
  stageLabel?: string;
  error?: string;
  action?: React.ReactNode;
}> = ({ icon, title, detail, bytes, done, progress, stageLabel, error, action }) => {
  const running = progress !== undefined || !!stageLabel;
  return (
    <li className="flex items-center gap-3 px-3.5 py-3">
      <span className="shrink-0 text-studio-muted">{icon}</span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium text-studio-strong">{title}</div>
        <div className={`truncate text-2xs ${error && !running ? 'text-red-400' : 'text-studio-muted'}`}>{error && !running ? error : stageLabel ?? detail}</div>
        {progress !== undefined && !stageLabel && (
          <div className="mt-1.5 flex items-center gap-2">
            <div className="h-1 flex-1 overflow-hidden rounded-full bg-studio-card">
              <div className="h-full rounded-full bg-studio-accent transition-all" style={{ width: `${progress}%` }} />
            </div>
            <span className="w-8 text-right text-2xs tabular-nums text-studio-muted">{Math.round(progress)}%</span>
          </div>
        )}
        {action && <div className="mt-0.5">{action}</div>}
      </div>
      <span className="shrink-0 text-2xs text-studio-muted">
        {done ? <Check className="h-4 w-4 text-emerald-400" /> : running ? <Loader2 className="h-4 w-4 animate-spin" /> : bytes > 0 ? fmtGb(bytes) : null}
      </span>
    </li>
  );
};
