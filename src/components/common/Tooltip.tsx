import React, { cloneElement, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

type Side = 'top' | 'bottom' | 'left' | 'right';

interface TipProps {
  /** Short label. Keep it to a few words. */
  label: React.ReactNode;
  /** Optional keyboard hint, e.g. "⌘K". */
  kbd?: string;
  side?: Side;
  delay?: number;
  disabled?: boolean;
  children: React.ReactElement;
}

/**
 * Hover/focus tooltip rendered in a portal so it is never clipped by scroll containers.
 * Wraps a single element and forwards its ref and mouse/focus handlers.
 */
export const Tip: React.FC<TipProps> = ({ label, kbd, side = 'bottom', delay = 350, disabled, children }) => {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; side: Side } | null>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  const tipRef = useRef<HTMLDivElement | null>(null);
  const timer = useRef<number | null>(null);

  const show = useCallback(() => {
    if (disabled) return;
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setOpen(true), delay);
  }, [delay, disabled]);

  const hide = useCallback(() => {
    if (timer.current) window.clearTimeout(timer.current);
    setOpen(false);
  }, []);

  useEffect(() => () => { if (timer.current) window.clearTimeout(timer.current); }, []);
  useEffect(() => { if (disabled) setOpen(false); }, [disabled]);

  useLayoutEffect(() => {
    if (!open || !triggerRef.current || !tipRef.current) return;
    const r = triggerRef.current.getBoundingClientRect();
    const t = tipRef.current.getBoundingClientRect();
    const gap = 6;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let s: Side = side;
    if (s === 'top' && r.top - t.height - gap < 4) s = 'bottom';
    if (s === 'bottom' && r.bottom + t.height + gap > vh - 4) s = 'top';
    if (s === 'left' && r.left - t.width - gap < 4) s = 'right';
    if (s === 'right' && r.right + t.width + gap > vw - 4) s = 'left';

    let top = 0;
    let left = 0;
    if (s === 'top' || s === 'bottom') {
      top = s === 'top' ? r.top - t.height - gap : r.bottom + gap;
      left = r.left + r.width / 2 - t.width / 2;
    } else {
      top = r.top + r.height / 2 - t.height / 2;
      left = s === 'left' ? r.left - t.width - gap : r.right + gap;
    }
    left = Math.max(4, Math.min(vw - t.width - 4, left));
    top = Math.max(4, Math.min(vh - t.height - 4, top));
    setPos({ top, left, side: s });
  }, [open, side, label]);

  const child = React.Children.only(children) as React.ReactElement<any>;
  const childProps = child.props as any;

  const trigger = cloneElement(child, {
    ref: (node: HTMLElement | null) => {
      triggerRef.current = node;
      const { ref } = child as any;
      if (typeof ref === 'function') ref(node);
      else if (ref && typeof ref === 'object') ref.current = node;
    },
    onMouseEnter: (e: React.MouseEvent) => { childProps.onMouseEnter?.(e); show(); },
    onMouseLeave: (e: React.MouseEvent) => { childProps.onMouseLeave?.(e); hide(); },
    onFocus: (e: React.FocusEvent) => { childProps.onFocus?.(e); show(); },
    onBlur: (e: React.FocusEvent) => { childProps.onBlur?.(e); hide(); },
    onMouseDown: (e: React.MouseEvent) => { childProps.onMouseDown?.(e); hide(); },
    onDragStart: (e: React.DragEvent) => { childProps.onDragStart?.(e); hide(); },
    'aria-label': childProps['aria-label'] ?? (typeof label === 'string' ? label : undefined),
  });

  return (
    <>
      {trigger}
      {open &&
        createPortal(
          <div
            ref={tipRef}
            role="tooltip"
            style={{ position: 'fixed', top: pos?.top ?? -9999, left: pos?.left ?? -9999, zIndex: 1000 }}
            className="pointer-events-none flex max-w-[260px] items-center gap-2 rounded-md border border-studio-border bg-studio-panel px-2 py-1 text-[11px] leading-snug text-studio-strong shadow-pop animate-pop"
          >
            <span>{label}</span>
            {kbd && (
              <kbd className="rounded border border-studio-border bg-studio-card px-1 font-sans text-2xs text-studio-muted">{kbd}</kbd>
            )}
          </div>,
          document.body
        )}
    </>
  );
};

/** Square icon button with a tooltip — the default control for toolbars. */
export const IconButton = React.forwardRef<
  HTMLButtonElement,
  React.ButtonHTMLAttributes<HTMLButtonElement> & { label: string; kbd?: string; side?: Side; active?: boolean; tone?: 'default' | 'danger' }
>(({ label, kbd, side, active, tone = 'default', className = '', children, ...rest }, ref) => (
  <Tip label={label} kbd={kbd} side={side}>
    <button
      ref={ref}
      type="button"
      {...rest}
      className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition-colors disabled:pointer-events-none disabled:opacity-35 ${
        active
          ? 'bg-studio-accent/15 text-studio-accent-fg'
          : tone === 'danger'
            ? 'text-studio-muted hover:bg-red-500/10 hover:text-red-400'
            : 'text-studio-muted hover:bg-studio-card hover:text-studio-strong'
      } ${className}`}
    >
      {children}
    </button>
  </Tip>
));
IconButton.displayName = 'IconButton';
