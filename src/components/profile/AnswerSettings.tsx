import React, { useEffect, useState } from 'react';
import { api } from '../../services/tauri';
import { CHECK_SETTING } from '../../lib/chatStore';

export const AnswerSettings: React.FC = () => {
  const [enabled, setEnabled] = useState(true);
  useEffect(() => { api.getSetting(CHECK_SETTING).then((v) => setEnabled(v !== 'off')); }, []);
  return (
    <div>
      <h3 className="mb-1.5 px-1 text-2xs font-semibold uppercase tracking-wide text-studio-muted">Answers</h3>
      <div className="rounded-xl border border-studio-border p-3.5">
        <label className="flex cursor-pointer items-center gap-2 text-xs text-studio-text">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => { setEnabled(e.target.checked); api.setSetting(CHECK_SETTING, e.target.checked ? 'on' : 'off'); }}
            className="accent-studio-accent"
          />
          Check answers against their sources and correct mistakes
        </label>
        <p className="mt-1.5 pl-5 text-2xs text-studio-muted">Takes about 10 seconds after an answer, and you can keep working meanwhile. Works with Qwen3.5 9B.</p>
      </div>
    </div>
  );
};
