import React, { useEffect, useState } from 'react';
import { Loader2, RefreshCw } from 'lucide-react';
import { AppUpdate } from '../../types';
import { api } from '../../services/tauri';
import { UpdateSteps } from '../common/UpdateNotice';

const SETTING = 'update_check';

export const UpdateSettings: React.FC = () => {
  const [enabled, setEnabled] = useState(true);
  const [checking, setChecking] = useState(false);
  /** undefined = not checked yet, null = up to date. */
  const [update, setUpdate] = useState<AppUpdate | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { api.getSetting(SETTING).then((v) => setEnabled(v !== 'off')); }, []);

  const check = async () => {
    setChecking(true);
    setError(null);
    try { setUpdate(await api.checkForUpdate(true)); } catch (e) { setError(String(e)); }
    setChecking(false);
  };

  return (
    <div>
      <h3 className="mb-1.5 px-1 text-2xs font-semibold uppercase tracking-wide text-studio-muted">Updates</h3>
      <div className="rounded-xl border border-studio-border p-3.5">
        <div className="flex items-center justify-between gap-3">
          <label className="flex cursor-pointer items-center gap-2 text-xs text-studio-text">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => { setEnabled(e.target.checked); api.setSetting(SETTING, e.target.checked ? 'on' : 'off'); }}
              className="accent-studio-accent"
            />
            Check GitHub for a new version once a day
          </label>
          <button onClick={check} disabled={checking} className="flex shrink-0 items-center gap-1.5 rounded-md border border-studio-border px-2.5 py-1 text-xs text-studio-text hover:border-studio-accent/50 hover:text-studio-strong disabled:opacity-60">
            {checking ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />} Check now
          </button>
        </div>
        {error && <p className="mt-2 text-xs text-red-400">{error}</p>}
        {!error && update === null && <p className="mt-2 text-xs text-studio-muted">You have the latest version.</p>}
        {!error && update && (
          <div className="mt-3">
            <p className="mb-1 text-xs font-medium text-studio-strong">Alexandria {update.version} is available</p>
            <UpdateSteps update={update} />
          </div>
        )}
      </div>
    </div>
  );
};
