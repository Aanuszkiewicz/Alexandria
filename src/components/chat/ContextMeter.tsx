import React from 'react';
import { ContextUse } from '../../types';
import { formatTokens, summarizeContext, trimNotices } from '../../lib/contextUse';
import { Tip } from '../common/Tooltip';

const R = 6;
const AROUND = 2 * Math.PI * R;
const NEARLY_FULL = 0.85;

/** A ring showing how much of the model's context window the latest answer used. */
export const ContextMeter: React.FC<{ use?: ContextUse; window?: number }> = ({ use, window }) => {
  if (!use && !window) return null;
  const s = use ? summarizeContext(use, window) : { share: 0, used: 0, window: window ?? 0, parts: [] };
  const percent = Math.round(s.share * 100);
  const trimmed = use ? Object.values(trimNotices(use)).filter(Boolean) : [];
  return (
    <Tip
      side="top"
      label={
        <span className="block min-w-[170px] py-0.5">
          <span className="flex justify-between gap-4 font-medium">
            <span>Context window</span>
            <span className="tabular-nums">{formatTokens(s.used)} / {formatTokens(s.window)}</span>
          </span>
          {s.parts.map((p) => (
            <span key={p.label} className="flex justify-between gap-4 text-studio-muted">
              <span>{p.label}</span>
              <span className="tabular-nums">{formatTokens(p.tokens)}</span>
            </span>
          ))}
          {trimmed.map((t) => <span key={t} className="mt-0.5 block text-amber-400">{t}</span>)}
        </span>
      }
    >
      <span role="img" tabIndex={0} aria-label={`Context window ${percent}% used`} className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md hover:bg-studio-card">
        <svg viewBox="0 0 16 16" className="h-4 w-4 -rotate-90" fill="none" strokeWidth={2}>
          <circle cx={8} cy={8} r={R} className="stroke-studio-border" />
          {s.share > 0 && (
            <circle
              cx={8} cy={8} r={R}
              strokeDasharray={`${AROUND * s.share} ${AROUND}`}
              className={s.share >= NEARLY_FULL ? 'stroke-amber-400' : 'stroke-studio-muted'}
            />
          )}
        </svg>
      </span>
    </Tip>
  );
};
