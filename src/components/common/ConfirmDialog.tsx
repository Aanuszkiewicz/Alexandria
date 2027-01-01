import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

interface Question {
  title: string;
  detail: string;
  /** The button that goes ahead, e.g. "Delete". */
  action: string;
}

let show: ((q: Question, answer: (yes: boolean) => void) => void) | null = null;

/** Ask before deleting something. Resolves to false if the user backs out. Needs `<ConfirmDialog />` mounted. */
export const confirmDelete = (title: string, detail: string, action = 'Delete'): Promise<boolean> =>
  new Promise((resolve) => (show ? show({ title, detail, action }, resolve) : resolve(false)));

/** Mounted once, in App. */
export const ConfirmDialog: React.FC = () => {
  const [question, setQuestion] = useState<Question | null>(null);
  const answer = useRef<((yes: boolean) => void) | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);

  const close = (yes: boolean) => {
    setQuestion(null);
    answer.current?.(yes);
    answer.current = null;
  };

  useEffect(() => {
    show = (q, resolve) => {
      answer.current?.(false);
      answer.current = resolve;
      setQuestion(q);
    };
    return () => { show = null; answer.current?.(false); };
  }, []);

  useEffect(() => {
    if (!question) return;
    const before = document.activeElement as HTMLElement | null;
    cancel.current?.focus(); // so a stray Return doesn't delete
    // Ahead of the windows underneath, which also close on Escape.
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        close(false);
      } else if (e.key === 'Tab') {
        e.preventDefault();
        const buttons = Array.from(box.current?.querySelectorAll('button') ?? []);
        buttons[(buttons.indexOf(document.activeElement as HTMLButtonElement) + 1) % buttons.length]?.focus();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => { window.removeEventListener('keydown', onKey, true); before?.focus?.(); };
  }, [question]);

  if (!question) return null;
  const button = 'rounded-md px-3 py-1.5 text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-studio-accent/60';
  return createPortal(
    // Presses stay in here, so menus that close on an outside click stay open.
    <div className="fixed inset-0 z-[950] flex items-center justify-center bg-black/50 p-6" onMouseDown={(e) => { e.stopPropagation(); if (e.target === e.currentTarget) close(false); }}>
      <div ref={box} role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-detail" className="w-full max-w-sm rounded-2xl border border-studio-border bg-studio-panel p-4 shadow-pop animate-pop">
        <h2 id="confirm-title" className="break-words text-sm font-semibold text-studio-strong">{question.title}</h2>
        <p id="confirm-detail" className="mt-1.5 text-xs text-studio-muted">{question.detail}</p>
        <div className="mt-4 flex justify-end gap-2">
          <button ref={cancel} onClick={() => close(false)} className={`${button} border border-studio-border text-studio-text hover:text-studio-strong`}>Cancel</button>
          <button onClick={() => close(true)} className={`${button} bg-red-600 text-white hover:bg-red-500`}>{question.action}</button>
        </div>
      </div>
    </div>,
    document.body,
  );
};
