import React, { useEffect, useState } from 'react';
import { Check, Copy, X } from 'lucide-react';
import { AppUpdate } from '../../types';
import { api } from '../../services/tauri';
import { IconButton } from './Tooltip';

const DISMISSED = 'updateDismissed';
const COMMAND = 'git pull && ./install.sh';
/** The backend contacts GitHub at most once a day; this covers an app left open for days. */
const RECHECK_MS = 6 * 60 * 60 * 1000;

export const UpdateSteps: React.FC<{ update: AppUpdate }> = ({ update }) => {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(COMMAND);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch { /* the command is on screen to type */ }
  };
  return (
    <>
      <p className="text-xs text-studio-muted">Quit Alexandria, then run this in the folder you installed it from:</p>
      <div className="mt-2 flex items-center justify-between gap-2 rounded-md bg-studio-bg py-0.5 pl-2 pr-0.5">
        <code className="select-text font-mono text-2xs text-studio-text">{COMMAND}</code>
        <IconButton label={copied ? 'Copied' : 'Copy'} onClick={copy}>
          {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
        </IconButton>
      </div>
      <button onClick={() => api.openExternal(update.url).catch(() => {})} className="mt-2 text-xs text-studio-accent hover:underline">What's new</button>
    </>
  );
};

export const UpdateNotice: React.FC = () => {
  const [update, setUpdate] = useState<AppUpdate | null>(null);
  useEffect(() => {
    const check = () => {
      // Being offline is normal here, so a failed check stays quiet.
      api.checkForUpdate(false)
        .then((u) => setUpdate(u && localStorage.getItem(DISMISSED) !== u.version ? u : null))
        .catch(() => {});
    };
    check();
    const timer = window.setInterval(check, RECHECK_MS);
    return () => window.clearInterval(timer);
  }, []);

  if (!update) return null;
  return (
    <div role="status" className="fixed bottom-4 left-4 z-[800] w-72 rounded-xl border border-studio-border bg-studio-panel p-3 shadow-pop animate-pop">
      <div className="mb-1 flex items-center justify-between">
        <h3 className="text-xs font-semibold text-studio-strong">Alexandria {update.version} is available</h3>
        <IconButton label="Dismiss" onClick={() => { localStorage.setItem(DISMISSED, update.version); setUpdate(null); }}><X className="h-3.5 w-3.5" /></IconButton>
      </div>
      <UpdateSteps update={update} />
    </div>
  );
};
