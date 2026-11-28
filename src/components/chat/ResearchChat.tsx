import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUp, BookOpen, Brain, Check, ChevronDown, ChevronRight, Copy, FileInput, FileText, Library,
  Loader2, MessageSquare, PanelRightClose, PanelRightOpen, Paperclip, Plus, RotateCcw, Sparkles, Square, Trash2, X,
} from 'lucide-react';
import { ChatAttachment, ChatMessage, ChatThread, CitationEvidence, EngineStatus, PinnedSource, SourceScope } from '../../types';
import { MarkdownMathView } from '../common/MarkdownMathView';
import { IconButton, Tip } from '../common/Tooltip';
import { DragPayload, endDrag, hasFiles, isInternalDrag, readDrop } from '../../lib/dnd';
import { citedIndices, splitThinking } from '../../lib/citations';
import { formatSectionPath } from '../evidence/SourceNoteCanvas';

interface ResearchChatProps {
  threads: ChatThread[];
  activeThreadId: string | null;
  onSelectThread: (id: string) => void;
  onNewThread: () => void;
  onDeleteThread: (id: string) => void;
  messages: ChatMessage[];
  onSend: (query: string) => void;
  onStop: () => void;
  onRegenerate: () => void;
  onInsert: (markdown: string) => void;
  onCitationClick: (evidence: CitationEvidence) => void;
  evidenceRegistry: Record<number, CitationEvidence>;
  isGenerating: boolean;
  grounded: boolean;
  onGroundedChange: (v: boolean) => void;
  think: boolean;
  onThinkChange: (v: boolean) => void;
  engine: EngineStatus;
  onOpenModels: () => void;
  scope: SourceScope;
  pins: PinnedSource[];
  attachments: ChatAttachment[];
  onAttach: (payload: DragPayload) => void;
  onRemoveAttachment: (id: string) => void;
  openDoc: { id: string; title: string };
  collapsed: boolean;
  onCollapsedChange: (v: boolean) => void;
}

export const ResearchChat: React.FC<ResearchChatProps> = (props) => {
  const {
    threads, activeThreadId, onSelectThread, onNewThread, onDeleteThread, messages, onSend, onStop, onRegenerate,
    onInsert, onCitationClick, evidenceRegistry, isGenerating, grounded, onGroundedChange, think, onThinkChange,
    engine, onOpenModels, scope, pins, attachments, onAttach, onRemoveAttachment, openDoc, collapsed, onCollapsedChange,
  } = props;

  const [input, setInput] = useState('');
  const [dragOver, setDragOver] = useState(false);
  const [threadMenu, setThreadMenu] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const stickToBottom = useRef(true);
  const dragDepth = useRef(0);

  // Follow the stream only while the user is at the bottom.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [messages]);
  useEffect(() => {
    stickToBottom.current = true;
  }, [activeThreadId]);

  // Auto-grow the composer.
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, [input]);

  const submit = (text = input) => {
    const q = text.trim();
    if (!q || isGenerating) return;
    stickToBottom.current = true;
    onSend(q);
    setInput('');
  };

  // ------------------------------------------------------------------ drag & drop
  const onDragEnter = (e: React.DragEvent) => {
    if (hasFiles(e)) return;
    e.preventDefault();
    dragDepth.current += 1;
    if (isInternalDrag(e)) setDragOver(true);
  };
  const onDragOver = (e: React.DragEvent) => {
    if (hasFiles(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  };
  const onDragLeave = () => {
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragOver(false);
  };
  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    dragDepth.current = 0;
    setDragOver(false);
    const payload = readDrop(e);
    endDrag();
    if (payload) {
      onAttach(payload);
      return;
    }
    // Plain text (e.g. a selection dragged from the note) goes into the composer.
    const text = e.dataTransfer.getData('text/plain');
    if (text) {
      setInput((cur) => (cur ? `${cur} ${text}` : text));
      inputRef.current?.focus();
    }
  };

  const activeThread = threads.find((t) => t.id === activeThreadId);
  const canThink = engine.reasoning === 'toggle';
  const alwaysThinks = engine.reasoning === 'always';
  const noModel = engine.state === 'no_model' || engine.state === 'error';

  if (collapsed) {
    return (
      <aside
        onDragEnter={(e) => { if (!hasFiles(e) && isInternalDrag(e)) onCollapsedChange(false); }}
        className="flex h-full w-11 shrink-0 flex-col items-center gap-1 border-l border-studio-border bg-studio-panel py-2"
      >
        <IconButton label="Show chat" kbd="⌘J" side="left" onClick={() => onCollapsedChange(false)}>
          <PanelRightOpen className="h-4 w-4" />
        </IconButton>
        <IconButton label="New chat" side="left" onClick={() => { onNewThread(); onCollapsedChange(false); }}>
          <Plus className="h-4 w-4" />
        </IconButton>
      </aside>
    );
  }

  const placeholder = !grounded
    ? 'Ask the model…'
    : scope === 'pinned' && pins.length
      ? `Ask your ${pins.length} pinned source${pins.length === 1 ? '' : 's'}…`
      : 'Ask your library…';

  return (
    <aside
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      className="relative flex h-full w-[400px] shrink-0 flex-col border-l border-studio-border bg-studio-panel"
    >
      {/* Header */}
      <div className="flex h-10 shrink-0 items-center justify-between gap-1 border-b border-studio-border px-2">
        <div className="relative min-w-0">
          <button
            onClick={() => setThreadMenu((o) => !o)}
            className="flex min-w-0 max-w-[260px] items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-studio-strong hover:bg-studio-card"
          >
            <MessageSquare className="h-3.5 w-3.5 shrink-0 text-studio-muted" />
            <span className="truncate">{activeThread?.title ?? 'New chat'}</span>
            {threads.length > 0 && <ChevronDown className="h-3 w-3 shrink-0 text-studio-muted" />}
          </button>
          {threadMenu && threads.length > 0 && (
            <ThreadMenu
              threads={threads}
              activeId={activeThreadId}
              onSelect={(id) => { onSelectThread(id); setThreadMenu(false); }}
              onDelete={onDeleteThread}
              onClose={() => setThreadMenu(false)}
            />
          )}
        </div>
        <div className="flex items-center">
          <IconButton label="New chat" onClick={onNewThread} disabled={!activeThreadId}>
            <Plus className="h-4 w-4" />
          </IconButton>
          <IconButton label="Hide chat" kbd="⌘J" onClick={() => onCollapsedChange(true)}>
            <PanelRightClose className="h-4 w-4" />
          </IconButton>
        </div>
      </div>

      {/* Messages */}
      <div
        ref={scrollRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        }}
        className="flex-1 overflow-y-auto px-4 py-4"
      >
        {messages.length === 0 ? (
          <EmptyState
            grounded={grounded}
            pins={pins}
            noModel={noModel}
            onOpenModels={onOpenModels}
            onPick={(q) => submit(q)}
          />
        ) : (
          <div className="space-y-5">
            {messages.map((m, i) =>
              m.role === 'user' ? (
                <UserBubble key={m.id} message={m} />
              ) : (
                <AssistantMessage
                  key={m.id}
                  message={m}
                  isLast={i === messages.length - 1}
                  isGenerating={isGenerating}
                  evidenceRegistry={evidenceRegistry}
                  onCitationClick={onCitationClick}
                  onInsert={onInsert}
                  onRegenerate={onRegenerate}
                  onOpenModels={onOpenModels}
                />
              )
            )}
          </div>
        )}
      </div>

      {/* Composer */}
      <div className="shrink-0 border-t border-studio-border p-2.5">
        <div className="rounded-xl border border-studio-border bg-studio-bg focus-within:border-studio-accent/50">
          {(attachments.length > 0 || openDoc.title) && (
            <div className="flex flex-wrap items-center gap-1 px-2 pt-2">
              {attachments.map((a) => (
                <span key={a.id} className="flex max-w-[200px] items-center gap-1 rounded-md bg-studio-card py-0.5 pl-1.5 pr-0.5 text-2xs text-studio-strong">
                  {a.kind === 'note' ? <FileText className="h-3 w-3 shrink-0 text-studio-muted" /> : <BookOpen className="h-3 w-3 shrink-0 text-studio-muted" />}
                  <span className="truncate">{a.title}</span>
                  <button onClick={() => onRemoveAttachment(a.id)} className="rounded p-0.5 text-studio-muted hover:text-studio-strong" aria-label={`Remove ${a.title}`}>
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
              {!attachments.some((a) => a.id === openDoc.id) && (
                <Tip label={`Attach “${openDoc.title}” as context`} side="top">
                  <button
                    onClick={() => onAttach({ kind: 'note', id: openDoc.id, title: openDoc.title })}
                    className="flex items-center gap-1 rounded-md px-1.5 py-0.5 text-2xs text-studio-muted hover:bg-studio-card hover:text-studio-strong"
                  >
                    <Paperclip className="h-3 w-3" />
                    {attachments.length === 0 && <span className="max-w-[160px] truncate">{openDoc.title}</span>}
                  </button>
                </Tip>
              )}
            </div>
          )}

          <textarea
            ref={inputRef}
            rows={1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                submit();
              }
            }}
            placeholder={placeholder}
            className="block w-full resize-none bg-transparent px-3 py-2 text-[13px] leading-relaxed text-studio-strong outline-none placeholder:text-studio-muted"
          />

          <div className="flex items-center justify-between px-1.5 pb-1.5">
            <div className="flex items-center gap-0.5">
              <div className="flex items-center rounded-md bg-studio-card/70 p-0.5">
                <Tip label="Answer from your library, with citations" side="top">
                  <button
                    onClick={() => onGroundedChange(true)}
                    className={`flex h-6 items-center gap-1 rounded px-1.5 text-2xs font-medium ${grounded ? 'bg-studio-panel text-studio-strong shadow-sm' : 'text-studio-muted hover:text-studio-text'}`}
                  >
                    <Library className="h-3 w-3" /> Library
                  </button>
                </Tip>
                <Tip label="Answer from the model's own knowledge" side="top">
                  <button
                    onClick={() => onGroundedChange(false)}
                    className={`flex h-6 items-center gap-1 rounded px-1.5 text-2xs font-medium ${!grounded ? 'bg-studio-panel text-studio-strong shadow-sm' : 'text-studio-muted hover:text-studio-text'}`}
                  >
                    <Sparkles className="h-3 w-3" /> Model
                  </button>
                </Tip>
              </div>
              {(canThink || alwaysThinks) && (
                <IconButton
                  label={alwaysThinks ? 'This model always reasons first' : think ? 'Thinking on: slower, more careful' : 'Thinking off: faster answers'}
                  side="top"
                  active={think || alwaysThinks}
                  disabled={alwaysThinks}
                  onClick={() => onThinkChange(!think)}
                  className={alwaysThinks ? '!opacity-70' : ''}
                >
                  <Brain className="h-3.5 w-3.5" />
                </IconButton>
              )}
            </div>
            {isGenerating ? (
              <IconButton label="Stop" side="top" onClick={onStop} className="!bg-studio-strong !text-studio-bg hover:!opacity-90">
                <Square className="h-3 w-3 fill-current" />
              </IconButton>
            ) : (
              <IconButton
                label="Send"
                kbd="↵"
                side="top"
                disabled={!input.trim()}
                onClick={() => submit()}
                className="!bg-studio-accent !text-white hover:!bg-studio-accent-hover disabled:!bg-studio-card disabled:!text-studio-muted"
              >
                <ArrowUp className="h-4 w-4" />
              </IconButton>
            )}
          </div>
        </div>
      </div>

      {dragOver && (
        <div className="pointer-events-none absolute inset-2 z-20 flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-studio-accent/60 bg-studio-panel/95">
          <Paperclip className="h-6 w-6 text-studio-accent-fg" />
          <span className="text-xs font-medium text-studio-strong">Drop to use as context</span>
        </div>
      )}
    </aside>
  );
};

// ---------------------------------------------------------------------------------------------

const ThreadMenu: React.FC<{
  threads: ChatThread[]; activeId: string | null; onSelect: (id: string) => void; onDelete: (id: string) => void; onClose: () => void;
}> = ({ threads, activeId, onSelect, onDelete, onClose }) => {
  const [armed, setArmed] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onDown = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [onClose]);
  return (
    <div ref={ref} className="absolute left-0 top-9 z-40 w-72 rounded-lg border border-studio-border bg-studio-panel p-1 shadow-pop animate-pop">
      <div className="max-h-72 overflow-y-auto">
        {threads.map((t) => (
          <div
            key={t.id}
            onClick={() => onSelect(t.id)}
            className={`group flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-xs ${t.id === activeId ? 'bg-studio-card text-studio-strong' : 'text-studio-text hover:bg-studio-card/70'}`}
          >
            <span className="min-w-0 flex-1 truncate">{t.title}</span>
            <span className="shrink-0 text-2xs text-studio-muted group-hover:hidden">{relativeTime(t.updatedAt)}</span>
            <button
              onClick={(e) => {
                e.stopPropagation();
                if (armed === t.id) onDelete(t.id);
                else { setArmed(t.id); window.setTimeout(() => setArmed((a) => (a === t.id ? null : a)), 3000); }
              }}
              className={`hidden shrink-0 rounded p-0.5 group-hover:block ${armed === t.id ? 'text-red-400' : 'text-studio-muted hover:text-red-400'}`}
              aria-label="Delete chat"
              title={armed === t.id ? 'Click again to delete' : 'Delete chat'}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
};

const EmptyState: React.FC<{ grounded: boolean; pins: PinnedSource[]; noModel: boolean; onOpenModels: () => void; onPick: (q: string) => void }> = ({
  grounded, pins, noModel, onOpenModels, onPick,
}) => {
  const suggestions = useMemo(() => {
    if (!grounded) return ['Explain this like I\'m new to the topic', 'What are the strongest counterarguments?'];
    if (pins.length >= 2) return [`Summarize ${pins[0].title}`, `Compare ${pins[0].title} and ${pins[1].title}`, `Key dates in ${pins[0].title}`];
    if (pins.length === 1) return [`Summarize ${pins[0].title}`, `What are the main points of ${pins[0].title}?`];
    return [];
  }, [grounded, pins]);

  if (noModel) {
    return (
      <div className="flex h-full flex-col items-center justify-center text-center">
        <Sparkles className="mb-3 h-6 w-6 text-studio-muted" />
        <p className="text-sm font-medium text-studio-strong">No model yet</p>
        <p className="mt-1 max-w-[240px] text-xs text-studio-muted">Download one to start asking questions. It runs entirely on this Mac.</p>
        <button onClick={onOpenModels} className="mt-4 rounded-lg bg-studio-accent px-3 py-1.5 text-xs font-medium text-white hover:bg-studio-accent-hover">
          Choose a model
        </button>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col items-center justify-center text-center">
      {grounded ? <Library className="mb-3 h-6 w-6 text-studio-muted" /> : <Sparkles className="mb-3 h-6 w-6 text-studio-muted" />}
      <p className="text-sm font-medium text-studio-strong">{grounded ? 'Ask your library' : 'Ask the model'}</p>
      <p className="mt-1 max-w-[260px] text-xs text-studio-muted">
        {grounded ? 'Answers cite the passages they come from.' : 'No sources. The model answers from what it knows.'}
      </p>
      {suggestions.length > 0 && (
        <div className="mt-5 flex w-full max-w-[300px] flex-col gap-1.5">
          {suggestions.map((s) => (
            <button
              key={s}
              onClick={() => onPick(s)}
              className="truncate rounded-lg border border-studio-border px-3 py-2 text-left text-xs text-studio-text hover:border-studio-accent/40 hover:bg-studio-card"
            >
              {s}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

const UserBubble: React.FC<{ message: ChatMessage }> = ({ message }) => {
  const atts = message.attachments ?? (message.referencedNoteTitle ? [message.referencedNoteTitle] : []);
  return (
    <div className="flex flex-col items-end gap-1">
      {atts.length > 0 && (
        <div className="flex flex-wrap justify-end gap-1">
          {atts.map((t) => (
            <span key={t} className="flex max-w-[220px] items-center gap-1 rounded-md border border-studio-border px-1.5 py-0.5 text-2xs text-studio-muted">
              <Paperclip className="h-2.5 w-2.5 shrink-0" />
              <span className="truncate">{t}</span>
            </span>
          ))}
        </div>
      )}
      <div className="max-w-[88%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-studio-card px-3.5 py-2 text-[13px] leading-relaxed text-studio-strong select-text">
        {message.content}
      </div>
    </div>
  );
};

const AssistantMessage: React.FC<{
  message: ChatMessage;
  isLast: boolean;
  isGenerating: boolean;
  evidenceRegistry: Record<number, CitationEvidence>;
  onCitationClick: (ev: CitationEvidence) => void;
  onInsert: (md: string) => void;
  onRegenerate: () => void;
  onOpenModels: () => void;
}> = ({ message, isLast, isGenerating, evidenceRegistry, onCitationClick, onInsert, onRegenerate, onOpenModels }) => {
  const [showThinking, setShowThinking] = useState(false);
  const [showAllSources, setShowAllSources] = useState(false);
  const [copied, setCopied] = useState(false);

  // Older messages may still have inline <think> blocks.
  const { reasoning: inlineReasoning, answer } = splitThinking(message.content);
  const reasoning = message.reasoning || inlineReasoning;
  const streaming = !!message.isStreaming && isLast && isGenerating;
  const registry = useMemo(() => {
    const r = { ...evidenceRegistry };
    for (const s of message.sources ?? []) r[s.index] = s;
    return r;
  }, [evidenceRegistry, message.sources]);

  const sources = message.sources ?? [];
  const cited = citedIndices(answer);
  const citedSources = cited.map((n) => sources.find((s) => s.index === n)).filter(Boolean) as CitationEvidence[];
  const uncited = sources.filter((s) => !cited.includes(s.index));
  const shownSources = showAllSources || citedSources.length === 0 ? [...citedSources, ...uncited] : citedSources;

  if (message.error) {
    const isModel = /model|engine|llama|download/i.test(message.error);
    return (
      <div className="rounded-lg border border-red-500/25 bg-red-500/5 px-3 py-2.5 text-xs text-studio-text">
        <p>{message.error}</p>
        <div className="mt-2 flex gap-2">
          {isModel && <button onClick={onOpenModels} className="font-medium text-studio-accent-fg hover:underline">Open models</button>}
          {isLast && <button onClick={onRegenerate} className="font-medium text-studio-muted hover:text-studio-strong">Try again</button>}
        </div>
      </div>
    );
  }

  return (
    <div className="group">
      {/* Status while waiting for the first token */}
      {streaming && !answer && !reasoning && (
        <div className="flex items-center gap-2 text-xs text-studio-muted">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          {message.mode === 'grounded' ? (sources.length ? `Reading ${sources.length} passages…` : 'Searching your library…') : 'Thinking…'}
        </div>
      )}

      {reasoning && (
        <div className="mb-2">
          <button
            onClick={() => setShowThinking((s) => !s)}
            className="flex items-center gap-1 text-2xs font-medium text-studio-muted hover:text-studio-text"
          >
            {streaming && !answer ? <Loader2 className="h-3 w-3 animate-spin" /> : <ChevronRight className={`h-3 w-3 transition-transform ${showThinking ? 'rotate-90' : ''}`} />}
            {streaming && !answer ? 'Thinking…' : 'Reasoning'}
          </button>
          {(showThinking || (streaming && !answer)) && (
            <div className="mt-1.5 max-h-48 overflow-y-auto whitespace-pre-wrap border-l-2 border-studio-border pl-3 text-2xs leading-relaxed text-studio-muted select-text">
              {reasoning.trim()}
            </div>
          )}
        </div>
      )}

      {!streaming && !answer && !reasoning && <p className="text-xs italic text-studio-muted">Stopped.</p>}

      {message.noMatches && (
        <div className="mb-2 inline-flex items-center gap-1 rounded-md bg-studio-card px-1.5 py-0.5 text-2xs text-studio-muted">
          <Library className="h-3 w-3" /> No matching sources
        </div>
      )}

      {answer && (
        <div className="select-text">
          <MarkdownMathView content={answer} evidenceRegistry={registry} onCitationClick={onCitationClick} compact />
          {streaming && <span className="ml-0.5 inline-block h-3.5 w-1.5 animate-pulse rounded-sm bg-studio-accent align-middle" />}
        </div>
      )}

      {!streaming && shownSources.length > 0 && (
        <div className="mt-2.5 space-y-0.5">
          {shownSources.map((s) => (
            <button
              key={s.index}
              onClick={() => onCitationClick(s)}
              className={`flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-2xs hover:bg-studio-card ${cited.includes(s.index) ? 'text-studio-text' : 'text-studio-muted'}`}
            >
              <span className="cite-chip !m-0 shrink-0">{s.index}</span>
              <span className="truncate">
                {s.articleTitle} <span className="text-studio-muted">· {formatSectionPath(s.sectionPath)}</span>
              </span>
            </button>
          ))}
          {!showAllSources && citedSources.length > 0 && uncited.length > 0 && (
            <button onClick={() => setShowAllSources(true)} className="px-1.5 text-2xs text-studio-muted hover:text-studio-text">
              +{uncited.length} more retrieved
            </button>
          )}
        </div>
      )}

      {!streaming && answer && (
        <div className={`mt-1.5 flex items-center gap-0.5 ${isLast ? '' : 'opacity-0 group-hover:opacity-100'}`}>
          <IconButton label="Add to note" side="top" className="!h-6 !w-6" onClick={() => onInsert(answer)}>
            <FileInput className="h-3.5 w-3.5" />
          </IconButton>
          <IconButton
            label={copied ? 'Copied' : 'Copy'}
            side="top"
            className="!h-6 !w-6"
            onClick={() => {
              navigator.clipboard.writeText(answer);
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1500);
            }}
          >
            {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
          </IconButton>
          {isLast && (
            <IconButton label="Regenerate" side="top" className="!h-6 !w-6" onClick={onRegenerate}>
              <RotateCcw className="h-3.5 w-3.5" />
            </IconButton>
          )}
          {message.mode === 'direct' && (
            <Tip label="Answered from model knowledge, not your library" side="top">
              <span className="ml-1 flex items-center gap-1 text-2xs text-studio-muted"><Sparkles className="h-3 w-3" /> Model</span>
            </Tip>
          )}
        </div>
      )}
    </div>
  );
};

function relativeTime(ts: number): string {
  const s = (Date.now() - ts) / 1000;
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 604800) return `${Math.floor(s / 86400)}d`;
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
