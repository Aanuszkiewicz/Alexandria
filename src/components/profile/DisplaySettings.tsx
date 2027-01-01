import React from 'react';
import { Minus, Plus } from 'lucide-react';
import { setZoom, stepZoom, useZoom, ZOOM_LEVELS } from '../../lib/zoom';
import { IconButton } from '../common/Tooltip';

export const DisplaySettings: React.FC = () => {
  const zoom = useZoom();
  return (
    <div>
      <h3 className="mb-1.5 px-1 text-2xs font-semibold uppercase tracking-wide text-studio-muted">Display</h3>
      <div className="flex items-center justify-between gap-3 rounded-xl border border-studio-border p-3.5">
        <span className="text-xs text-studio-text">Text and interface size</span>
        <div className="flex items-center gap-1">
          {zoom !== 100 && <button onClick={() => setZoom(100)} className="mr-1 rounded-md px-2 py-1 text-xs text-studio-muted hover:bg-studio-card hover:text-studio-strong">Reset</button>}
          <IconButton label="Smaller" kbd="⌘−" disabled={zoom === ZOOM_LEVELS[0]} onClick={() => stepZoom(-1)}><Minus className="h-3.5 w-3.5" /></IconButton>
          <span aria-live="polite" className="w-10 text-center text-xs tabular-nums text-studio-strong">{zoom}%</span>
          <IconButton label="Larger" kbd="⌘+" disabled={zoom === ZOOM_LEVELS[ZOOM_LEVELS.length - 1]} onClick={() => stepZoom(1)}><Plus className="h-3.5 w-3.5" /></IconButton>
        </div>
      </div>
    </div>
  );
};
