import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BookOpen, Check, Copy, Pin } from 'lucide-react';
import { CitationEvidence } from '../../types';
import { formatSectionPath } from '../evidence/SourceNoteCanvas';
import { Tip } from './Tooltip';

interface CitationChipProps {
  index: number;
  evidence?: CitationEvidence;
  onOpen?: (evidence: CitationEvidence) => void;
  onPinArticle?: (title: string) => void;
}

/**
 * Inline [n] citation. Hover shows the cited passage; click opens it beside the note.
 * Rendered in a portal so scroll containers never clip it.
 */
export const CitationChip: React.FC<CitationChipProps> = ({ index, evidence, onOpen, onPinArticle }) => {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const [copied, setCopied] = useState(false);
  const chipRef = useRef<HTMLButtonElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const timer = useRef<number | null>(null);

  const enter = () => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setOpen(true), 180);
  };
  const leave = () => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setOpen(false), 160);
  };
  useEffect(() => () => { if (timer.current) window.clearTimeout(timer.current); }, []);

  useLayoutEffect(() => {
    if (!open || !chipRef.current || !cardRef.current) return;
    const r = chipRef.current.getBoundingClientRect();
    const c = cardRef.current.getBoundingClientRect();
    const above = r.top - c.height - 8 > 8;
    const top = above ? r.top - c.height - 8 : r.bottom + 8;
    const left = Math.max(8, Math.min(window.innerWidth - c.width - 8, r.left + r.width / 2 - c.width / 2));
    setPos({ top, left });
  }, [open]);

  if (!evidence) {
    return (
      <Tip label="Source not found in this notebook">
        <span className="cite-chip missing">{index}</span>
      </Tip>
    );
  }

  const copy = (e: React.MouseEvent) => {
    e.stopPropagation();
    navigator.clipboard.writeText(`> ${evidence.text}\n> — ${evidence.articleTitle}, ${formatSectionPath(evidence.sectionPath)}`);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };

  return (
    <>
      <button
        ref={chipRef}
        type="button"
        className="cite-chip"
        onMouseEnter={enter}
        onMouseLeave={leave}
        onMouseDown={(e) => e.preventDefault()}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setOpen(false);
          onOpen?.(evidence);
        }}
      >
        {index}
      </button>
      {open &&
        createPortal(
          <div
            ref={cardRef}
            onMouseEnter={enter}
            onMouseLeave={leave}
            style={{ position: 'fixed', top: pos?.top ?? -9999, left: pos?.left ?? -9999, zIndex: 950 }}
            className="w-[360px] rounded-xl border border-studio-border bg-studio-panel p-3 text-left shadow-pop animate-pop"
          >
            <div className="mb-1.5 flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="truncate text-xs font-semibold text-studio-strong">{evidence.articleTitle}</div>
                <div className="truncate text-2xs text-studio-muted">{formatSectionPath(evidence.sectionPath)}</div>
              </div>
              <span className="cite-chip shrink-0 cursor-default">{index}</span>
            </div>
            <p className="max-h-40 overflow-y-auto text-xs leading-relaxed text-studio-text">{evidence.text}</p>
            <div className="mt-2 flex items-center justify-end gap-0.5 border-t border-studio-border-subtle pt-2">
              <CardAction label={copied ? 'Copied' : 'Copy quote'} onClick={copy}>
                {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
              </CardAction>
              {onPinArticle && !evidence.sourceId && (
                <CardAction label="Pin source" onClick={(e) => { e.stopPropagation(); onPinArticle(evidence.articleTitle); }}>
                  <Pin className="h-3.5 w-3.5" />
                </CardAction>
              )}
              <CardAction label="Open" onClick={(e) => { e.stopPropagation(); setOpen(false); onOpen?.(evidence); }}>
                <BookOpen className="h-3.5 w-3.5" />
              </CardAction>
            </div>
          </div>,
          document.body
        )}
    </>
  );
};

const CardAction: React.FC<{ label: string; onClick: (e: React.MouseEvent) => void; children: React.ReactNode }> = ({ label, onClick, children }) => (
  <Tip label={label} side="top">
    <button onClick={onClick} className="flex h-7 w-7 items-center justify-center rounded-md text-studio-muted hover:bg-studio-card hover:text-studio-strong">
      {children}
    </button>
  </Tip>
);
