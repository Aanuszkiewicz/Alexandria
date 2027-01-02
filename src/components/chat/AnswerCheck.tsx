import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, BookOpen, CircleCheck, CircleHelp, Loader2, PencilLine, Undo2 } from 'lucide-react';
import { ChatMessage, CheckedSentence, CitationEvidence } from '../../types';
import { answerStatus, claimText, sentences } from '../../lib/answerCheck';
import { formatSectionPath } from '../evidence/SourceNoteCanvas';
import { Tip } from '../common/Tooltip';

const TONES = {
  running: { Icon: Loader2, className: 'text-studio-muted', icon: 'animate-spin' },
  green: { Icon: CircleCheck, className: 'text-emerald-500', icon: '' },
  blue: { Icon: PencilLine, className: 'text-blue-400', icon: '' },
  amber: { Icon: AlertTriangle, className: 'text-amber-500', icon: '' },
  gray: { Icon: CircleHelp, className: 'text-studio-muted', icon: '' },
};

/** What is known about an answer, in an icon and a few words. */
export const AnswerStatusLine: React.FC<{ message: ChatMessage; onStop: (messageId: string) => void }> = ({ message, onStop }) => {
  const status = answerStatus(message);
  const { Icon, className, icon } = TONES[status.tone];
  return (
    <div className="mt-2 flex items-center gap-2 text-2xs" role="status">
      <Tip label={<span className="block max-w-[240px]">{status.tip}</span>} side="top">
        <span data-tone={status.tone} className={`inline-flex items-center gap-1.5 font-medium ${className}`}>
          <Icon className={`h-3.5 w-3.5 shrink-0 ${icon}`} aria-hidden /> {status.label}
        </span>
      </Tip>
      {status.tone === 'running' && <button onClick={() => onStop(message.id)} className="text-studio-muted hover:text-studio-strong">Stop</button>}
    </div>
  );
};

/** One checked sentence inside the answer. A corrected one shows what it said before on hover. */
export const CheckedText: React.FC<{
  sentence: CheckedSentence;
  evidence: Record<number, CitationEvidence>;
  onOpen: (e: CitationEvidence) => void;
  onUndo: () => void;
  children: React.ReactNode;
}> = ({ sentence, evidence, onOpen, onUndo, children }) => {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const ref = useRef<HTMLSpanElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const timer = useRef(0);
  const later = (v: boolean) => { window.clearTimeout(timer.current); timer.current = window.setTimeout(() => setOpen(v), v ? 250 : 180); };
  useEffect(() => () => window.clearTimeout(timer.current), []);
  useLayoutEffect(() => {
    if (!open || !ref.current || !card.current) return;
    const r = ref.current.getBoundingClientRect();
    const c = card.current.getBoundingClientRect();
    setPos({
      top: r.top - c.height - 8 > 8 ? r.top - c.height - 8 : r.bottom + 8,
      left: Math.max(8, Math.min(window.innerWidth - c.width - 8, r.left + r.width / 2 - c.width / 2)),
    });
  }, [open]);

  if (sentence.verdict === 'uncertain') {
    return <Tip label="The cited source may not say this"><span className="check-uncertain">{children}</span></Tip>;
  }
  if (sentence.verdict !== 'fixed') return <span className={sentence.verdict === 'fixing' ? 'check-fixing' : 'check-reading'}>{children}</span>;

  const source = sentences(sentence.text)[0]?.cites.map((n) => evidence[n]).find(Boolean);
  // A citation in the sentence has a card of its own.
  const onChip = (e: React.SyntheticEvent) => !!(e.target as HTMLElement).closest?.('.cite-chip');
  return (
    <>
      <span
        ref={ref}
        tabIndex={0}
        className="check-fixed"
        onMouseOver={(e) => later(!onChip(e))}
        onMouseLeave={() => later(false)}
        onFocus={(e) => { if (!onChip(e)) later(true); }}
        onBlur={(e) => { if (!card.current?.contains(e.relatedTarget as Node)) later(false); }}
      >
        {children}
      </span>
      {open && createPortal(
        <div
          ref={card}
          onMouseEnter={() => later(true)}
          onMouseLeave={() => later(false)}
          onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false); }}
          style={{ position: 'fixed', top: pos?.top ?? -9999, left: pos?.left ?? -9999, zIndex: 950 }}
          className="w-[340px] rounded-xl border border-studio-border bg-studio-panel p-3 text-left text-xs leading-relaxed shadow-pop animate-pop"
        >
          <div className="text-2xs font-semibold text-studio-muted">Corrected. It said:</div>
          <p className="mt-0.5 max-h-24 overflow-y-auto text-studio-text">{claimText(sentence.original ?? '').replace(/\*/g, '')}</p>
          {source && (
            <>
              <div className="mt-2 truncate text-2xs font-semibold text-studio-muted">{source.articleTitle} · {formatSectionPath(source.sectionPath)}</div>
              <p className="mt-0.5 max-h-32 overflow-y-auto text-studio-text">{source.text}</p>
            </>
          )}
          <div className="mt-2 flex justify-end gap-1 border-t border-studio-border-subtle pt-2">
            {source && <button onClick={() => { setOpen(false); onOpen(source); }} className="flex items-center gap-1 rounded-md px-2 py-1 text-studio-muted hover:bg-studio-card hover:text-studio-strong"><BookOpen className="h-3.5 w-3.5" /> Open source</button>}
            <button onClick={() => { setOpen(false); onUndo(); }} className="flex items-center gap-1 rounded-md px-2 py-1 text-studio-muted hover:bg-studio-card hover:text-studio-strong"><Undo2 className="h-3.5 w-3.5" /> Undo</button>
          </div>
        </div>,
        document.body
      )}
    </>
  );
};
