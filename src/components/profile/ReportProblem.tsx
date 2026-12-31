import React, { useState } from 'react';
import { Bug, Check, Copy, ExternalLink } from 'lucide-react';
import { api } from '../../services/tauri';

const ISSUE_BODY = '**What I did**\n\n\n**What I expected**\n\n\n**What happened**\n\n\n**Report** (in Alexandria: Settings → System → Create report, then paste it here)\n\n';
const ISSUE_URL = `https://github.com/Aanuszkiewicz/Alexandria/issues/new?body=${encodeURIComponent(ISSUE_BODY)}`;

/** The user reads the report first and sends it themselves; the app sends nothing. */
export const ReportProblem: React.FC = () => {
  const [report, setReport] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const attempt = async (fn: () => Promise<unknown>) => {
    setError(null);
    try { await fn(); } catch (e) { setError(String(e)); }
  };
  const copy = () => attempt(async () => {
    await navigator.clipboard.writeText(report ?? '');
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  });

  const button = 'flex items-center gap-1.5 rounded-md border border-studio-border px-2.5 py-1 text-xs text-studio-text hover:border-studio-accent/50 hover:text-studio-strong';
  return (
    <div>
      <h3 className="mb-1.5 px-1 text-2xs font-semibold uppercase tracking-wide text-studio-muted">Report a problem</h3>
      <div className="rounded-xl border border-studio-border p-3.5">
        <p className="text-xs text-studio-muted">
          The report lists your Mac, the model and library in use, and recent errors. It leaves out your questions, notes and documents. Nothing is sent until you post it yourself.
        </p>
        {report !== null && (
          <textarea readOnly value={report} aria-label="Problem report" className="mt-3 h-40 w-full resize-none rounded-lg border border-studio-border bg-studio-bg p-2 font-mono text-2xs text-studio-text outline-none" />
        )}
        {error && <p className="mt-2 text-xs text-red-400">{error}</p>}
        <div className="mt-3 flex items-center gap-2">
          {report === null ? (
            <button onClick={() => attempt(async () => setReport(await api.getProblemReport()))} className={button}><Bug className="h-3.5 w-3.5" /> Create report</button>
          ) : (
            <button onClick={copy} className={button}>{copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />} {copied ? 'Copied' : 'Copy'}</button>
          )}
          <button onClick={() => attempt(() => api.openExternal(ISSUE_URL))} className={button}><ExternalLink className="h-3.5 w-3.5" /> Open GitHub issue</button>
        </div>
      </div>
    </div>
  );
};
