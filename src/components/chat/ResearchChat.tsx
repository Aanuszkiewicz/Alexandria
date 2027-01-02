import React, { memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUp, BookOpen, Brain, Check, ChevronDown, ChevronRight, Copy, FileInput, FilePlus, FileText, Library,
  Loader2, MessageSquare, PanelRightClose, PanelRightOpen, Paperclip, Plus, RotateCcw, Scissors, Sparkles, Square, Upload, X,
} from 'lucide-react';
import { ChatMessage, ChatSummary, CitationEvidence, EngineStatus, NotebookSummary, PinnedSource, SourceScope } from '../../types';
import { chatStore, draftKey, selectAttachments, useChats } from '../../lib/chatStore';
import { ChatSwitcher } from './ChatSwitcher';
import { AnswerStatusLine, CheckedText } from './AnswerCheck';
import { ContextMeter } from './ContextMeter';
import { ModelMenu } from './ModelMenu';
import { MarkdownMathView } from '../common/MarkdownMathView';
import { IconButton, Tip } from '../common/Tooltip';
import { DragPayload, endDrag, hasFiles, isInternalDrag, readDrop } from '../../lib/dnd';
import { markAnswer } from '../../lib/answerCheck';
import { trimNotices } from '../../lib/contextUse';
import { citedIndices, splitThinking, stripCitations } from '../../lib/citations';
import { formatSectionPath } from '../evidence/SourceNoteCanvas';

interface ResearchChatProps {
  notebookId: string;
  notebooks: NotebookSummary[];
  listOpen: boolean;
  onListOpenChange: (open: boolean) => void;
  onOpenChat: (chat: ChatSummary) => void;
  onSend: (query: string, regenerate?: boolean) => void;
  onAddSources: (files: File[]) => void;
  onInsert: (markdown: string) => void;
  onOpenNote: (id: string) => void;
  onUndoNote: (id: string, savedAt: string) => void;
  onCitationClick: (evidence: CitationEvidence) => void;
  evidenceRegistry: Record<number, CitationEvidence>;
  grounded: boolean;
  onGroundedChange: (v: boolean) => void;
  think: boolean;
  onThinkChange: (v: boolean) => void;
  engine: EngineStatus;
  onOpenModels: () => void;
  scope: SourceScope;
  pins: PinnedSource[];
  hasOwnSources: boolean;
  onAttach: (payload: DragPayload) => void;
  openDoc: { id: string; title: string };
  collapsed: boolean;
  onCollapsedChange: (v: boolean) => void;
}

const NO_MESSAGES: ChatMessage[] = [];

/** A function whose identity never changes but always runs the latest version, so memoized
 *  messages don't re-render with every streamed token. */
function useStable<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  const latest = useRef(fn);
  latest.current = fn;
  return useCallback((...args: A) => latest.current(...args), []);
}

export const ResearchChat: React.FC<ResearchChatProps> = (props) => {
  const {
    notebookId, notebooks, listOpen, onListOpenChange, onOpenChat, onSend, onAddSources, evidenceRegistry, grounded, onGroundedChange,
    think, onThinkChange, engine, scope, pins, hasOwnSources, onAttach, openDoc, collapsed, onCollapsedChange,
  } = props;

  const activeThreadId = useChats((s) => s.activeId);
  const activeThread = useChats((s) => (s.activeId ? s.threads[s.activeId] : undefined));
  const isGenerating = useChats((s) => !!s.activeId && !!s.running[s.activeId]);
  const othersBusy = useChats((s) => Object.keys(s.running).some((id) => id !== s.activeId));
  const othersUnread = useChats((s) => Object.keys(s.unread).length > 0);
  const messages = activeThread?.messages ?? NO_MESSAGES;

  // Each chat keeps its own unsent text and attachments.
  const key = draftKey(activeThreadId, notebookId);
  const input = useChats((s) => s.drafts[key] ?? '');
  const attachments = useChats(selectAttachments(key));
  const setInput = (text: string) => chatStore.setDraft(key, text);

  const onInsert = useStable(props.onInsert);
  const onOpenNote = useStable(props.onOpenNote);
  const onUndoNote = useStable(props.onUndoNote);
  const onNewNote = useStable(async (messageId: string) => {
    if (!activeThreadId) return;
    try { await chatStore.makeNote(activeThreadId, messageId); } catch { /* the app already said that saving failed */ }
  });
  const onCitationClick = useStable(props.onCitationClick);
  const onStopCheck = useStable((messageId: string) => chatStore.stopCheck(messageId));
  const onUndoFix = useStable((messageId: string, i: number) => { if (activeThreadId) void chatStore.undoFix(activeThreadId, messageId, i); });
  const onOpenModels = useStable(props.onOpenModels);
  const onNewThread = () => { chatStore.open(null); inputRef.current?.focus(); };
  const onRegenerate = useStable(() => {
    const lastUser = [...messages].reverse().find((m) => m.role === 'user');
    if (lastUser) onSend(lastUser.content, true);
  });

  const [dragOver, setDragOver] = useState<'context' | 'files' | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const stickToBottom = useRef(true);
  const dragDepth = useRef(0);
  /** Where each chat was left: a scroll offset, or absent for the end. */
  const scrollPositions = useRef(new Map<string, number>());
  const shownChat = useRef<string | null>(null);

  // Return to where this chat was left; then follow the stream only while the user is at the end.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (shownChat.current !== activeThreadId) {
      shownChat.current = activeThreadId;
      const left = activeThreadId ? scrollPositions.current.get(activeThreadId) : undefined;
      stickToBottom.current = left === undefined;
      if (left !== undefined) el.scrollTop = left;
    }
    if (stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [messages, activeThreadId, collapsed]);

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
  };

  // ------------------------------------------------------------------ drag & drop
  const onDragEnter = (e: React.DragEvent) => {
    e.preventDefault();
    dragDepth.current += 1;
    if (hasFiles(e)) setDragOver('files');
    else if (isInternalDrag(e)) setDragOver('context');
  };
  const onDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  };
  const onDragLeave = () => {
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragOver(null);
  };
  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    dragDepth.current = 0;
    setDragOver(null);
    if (hasFiles(e)) {
      onAddSources(Array.from(e.dataTransfer.files));
      return;
    }
    const payload = readDrop(e);
    endDrag();
    if (payload) {
      onAttach(payload);
      return;
    }
    // Plain text (e.g. a selection dragged from the note) goes into the composer.
    const text = e.dataTransfer.getData('text/plain');
    if (text) {
      setInput(input ? `${input} ${text}` : text);
      inputRef.current?.focus();
    }
  };

  const canThink = engine.reasoning === 'toggle';
  const alwaysThinks = engine.reasoning === 'always';
  const lastUse = useMemo(() => [...messages].reverse().find((m) => m.context)?.context, [messages]);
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
    : scope === 'pinned' && (pins.length || hasOwnSources)
      ? 'Ask your sources…'
      : hasOwnSources ? 'Ask your library and sources…' : 'Ask your library…';

  return (
    <aside
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      className="relative flex h-full w-[min(400px,40vw)] shrink-0 flex-col border-l border-studio-border bg-studio-panel"
    >
      {/* Header */}
      <div className="flex h-10 shrink-0 items-center justify-between gap-1 border-b border-studio-border px-2">
        <div className="relative min-w-0">
          <button
            // The list closes on any outside mousedown, which would make this click reopen it.
            onMouseDown={(e) => e.stopPropagation()}
            onMouseDownCapture={(e) => e.nativeEvent.stopImmediatePropagation()}
            onClick={() => onListOpenChange(!listOpen)}
            title="All chats (⌘K)"
            className="flex min-w-0 max-w-[260px] items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-studio-strong hover:bg-studio-card"
          >
            <MessageSquare className="h-3.5 w-3.5 shrink-0 text-studio-muted" />
            <span className="truncate">{activeThread?.title ?? 'New chat'}</span>
            <ChevronDown className="h-3 w-3 shrink-0 text-studio-muted" />
            {othersBusy ? <Loader2 className="h-3 w-3 shrink-0 animate-spin text-studio-muted" aria-label="Another chat is answering" />
              : othersUnread ? <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-studio-accent" aria-label="New answer in another chat" /> : null}
          </button>
          {listOpen && (
            <ChatSwitcher
              notebookId={notebookId}
              notebooks={notebooks}
              onSelect={(c) => { onListOpenChange(false); onOpenChat(c); }}
              onClose={() => onListOpenChange(false)}
            />
          )}
        </div>
        <div className="flex items-center">
          <IconButton label="New chat" kbd="⌘N" onClick={onNewThread} disabled={!activeThreadId}>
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
          if (!activeThreadId) return;
          if (stickToBottom.current) scrollPositions.current.delete(activeThreadId);
          else scrollPositions.current.set(activeThreadId, el.scrollTop);
        }}
        className="flex-1 overflow-y-auto px-4 py-4"
      >
        {messages.length === 0 ? (
          <EmptyState
            grounded={grounded}
            pins={pins}
            hasOwnSources={hasOwnSources}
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
                  isGenerating={isGenerating && i === messages.length - 1}
                  evidenceRegistry={evidenceRegistry}
                  onCitationClick={onCitationClick}
                  onInsert={onInsert}
                  onNewNote={onNewNote}
                  onOpenNote={onOpenNote}
                  onUndoNote={onUndoNote}
                  onStopCheck={onStopCheck}
                  onUndoFix={onUndoFix}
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
                  <button onClick={() => chatStore.setAttachments(key, (prev) => prev.filter((x) => x.id !== a.id))} className="rounded p-0.5 text-studio-muted hover:text-studio-strong" aria-label={`Remove ${a.title}`}>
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
            <div className="flex min-w-0 items-center gap-0.5">
              <div className="flex shrink-0 items-center rounded-md bg-studio-card/70 p-0.5">
                <Tip label="Answer from your library and sources, with citations" side="top">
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
              <ModelMenu engine={engine} onOpenModels={onOpenModels} />
              <ContextMeter use={lastUse} window={engine.contextWindow} />
            </div>
            {isGenerating ? (
              <IconButton label="Stop" side="top" onClick={() => { if (activeThreadId) chatStore.stop(activeThreadId); }} className="!bg-studio-strong !text-studio-bg hover:!opacity-90">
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
          {dragOver === 'files' ? <Upload className="h-6 w-6 text-studio-accent-fg" /> : <Paperclip className="h-6 w-6 text-studio-accent-fg" />}
          <span className="text-xs font-medium text-studio-strong">{dragOver === 'files' ? 'Drop to add as sources' : 'Drop to use as context'}</span>
        </div>
      )}
    </aside>
  );
};

// ---------------------------------------------------------------------------------------------

const EmptyState: React.FC<{ grounded: boolean; pins: PinnedSource[]; hasOwnSources: boolean; noModel: boolean; onOpenModels: () => void; onPick: (q: string) => void }> = ({
  grounded, pins, hasOwnSources, noModel, onOpenModels, onPick,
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
      <p className="text-sm font-medium text-studio-strong">{!grounded ? 'Ask the model' : hasOwnSources ? 'Ask your library and sources' : 'Ask your library'}</p>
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

const UserBubble: React.FC<{ message: ChatMessage }> = memo(({ message }) => {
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
});

const AssistantMessage: React.FC<{
  message: ChatMessage;
  isLast: boolean;
  isGenerating: boolean;
  evidenceRegistry: Record<number, CitationEvidence>;
  onCitationClick: (ev: CitationEvidence) => void;
  onInsert: (md: string) => void;
  onNewNote: (messageId: string) => void;
  onOpenNote: (id: string) => void;
  onUndoNote: (id: string, savedAt: string) => void;
  onStopCheck: (messageId: string) => void;
  onUndoFix: (messageId: string, sentence: number) => void;
  onRegenerate: () => void;
  onOpenModels: () => void;
}> = memo(({ message, isLast, isGenerating, evidenceRegistry, onCitationClick, onInsert, onNewNote, onOpenNote, onUndoNote, onStopCheck, onUndoFix, onRegenerate, onOpenModels }) => {
  const [showThinking, setShowThinking] = useState(false);
  const [showAllSources, setShowAllSources] = useState(false);
  const [copied, setCopied] = useState(false);
  const [showText, setShowText] = useState(false);

  // Older messages may still have inline <think> blocks.
  const { reasoning: inlineReasoning, answer } = splitThinking(message.content);
  const reasoning = message.reasoning || inlineReasoning;
  const streaming = !!message.isStreaming && isLast && isGenerating;
  const registry = useMemo(() => {
    // Only this answer's own sources: any other number would open an unrelated passage.
    // Messages from before sources were stored fall back to the notebook's.
    if (!message.sources) return message.mode === 'direct' ? {} : evidenceRegistry;
    return Object.fromEntries(message.sources.map((s) => [s.index, s]));
  }, [evidenceRegistry, message.sources, message.mode]);

  // A requested note is read in the notebook, so the chat only says where it went.
  const textHidden = !!message.note?.requested && !showText;
  const sources = message.sources ?? [];
  const cited = citedIndices(answer);
  const citedSources = cited.map((n) => sources.find((s) => s.index === n)).filter(Boolean) as CitationEvidence[];
  const uncited = sources.filter((s) => !cited.includes(s.index));
  const shownSources = showAllSources || citedSources.length === 0 ? [...citedSources, ...uncited] : citedSources;

  const trimmed = message.context ? trimNotices(message.context) : {};
  // In a long chat every answer leaves out older messages, so only the latest one says so.
  const notices = [trimmed.attachment, isLast ? trimmed.history : undefined].filter(Boolean);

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
          {message.status === 'queued' ? 'Waiting for another chat’s answer to finish…'
            : message.status === 'loading' ? 'Loading the model…'
              : message.mode === 'grounded' ? (sources.length ? `Reading ${sources.length} passages…` : 'Searching…') : message.asNote ? 'Writing the note…' : 'Thinking…'}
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

      {!streaming && !answer && (!reasoning || message.interrupted) && <p className="text-xs italic text-studio-muted">{message.interrupted ? 'This answer was cut short.' : 'Stopped.'}{isLast && <> <button onClick={onRegenerate} className="not-italic text-studio-accent-fg hover:underline">Try again</button></>}</p>}

      {notices.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-1">
          {notices.map((n) => (
            <Tip key={n} label={n === trimmed.attachment ? 'To search all of it, add it as a source' : 'Left out to keep answers quick'}>
              <span className="inline-flex items-center gap-1 rounded-md bg-studio-card px-1.5 py-0.5 text-2xs text-studio-muted">
                <Scissors className="h-3 w-3" /> {n}
              </span>
            </Tip>
          ))}
        </div>
      )}

      {message.note && (
        <div className="mb-2 flex items-center gap-2 rounded-lg border border-studio-border px-2.5 py-2 text-xs">
          <FilePlus className="h-3.5 w-3.5 shrink-0 text-studio-accent-fg" />
          <span className="min-w-0 flex-1 truncate text-studio-text">Created <span className="font-medium text-studio-strong">{message.note.title}</span></span>
          {message.note.requested && <button onClick={() => setShowText((v) => !v)} className="text-studio-muted hover:text-studio-strong">{showText ? 'Hide text' : 'Show text'}</button>}
          <button onClick={() => onUndoNote(message.note!.id, message.note!.savedAt)} className="text-studio-muted hover:text-studio-strong">Undo</button>
          <button onClick={() => onOpenNote(message.note!.id)} className="font-medium text-studio-accent-fg hover:underline">Open</button>
        </div>
      )}

      {answer && !textHidden && (
        <div className="select-text">
          <MarkdownMathView
            content={streaming ? answer : markAnswer(answer, message.check)}
            evidenceRegistry={registry}
            onCitationClick={onCitationClick}
            renderChecked={(i, children) => (
              <CheckedText sentence={message.check!.sentences[i]} evidence={registry} onOpen={onCitationClick} onUndo={() => onUndoFix(message.id, i)}>{children}</CheckedText>
            )}
            compact
          />
          {streaming && <span className="ml-0.5 inline-block h-3.5 w-1.5 animate-pulse rounded-sm bg-studio-accent align-middle" />}
        </div>
      )}

      {!streaming && answer && message.interrupted && (
        <p className="mt-1 text-2xs italic text-studio-muted">This answer was cut short.{isLast && <> <button onClick={onRegenerate} className="not-italic text-studio-accent-fg hover:underline">Try again</button></>}</p>
      )}

      {!streaming && answer && <AnswerStatusLine message={message} onStop={onStopCheck} />}

      {!streaming && !textHidden && shownSources.length > 0 && (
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
          <IconButton label="Add to note" side="top" className="!h-6 !w-6" onClick={() => onInsert(stripCitations(answer, Object.keys(registry).map(Number)))}>
            <FileInput className="h-3.5 w-3.5" />
          </IconButton>
          {!message.note && !(message.asNote && message.check?.state === 'running') && (
            <IconButton label="New note" side="top" className="!h-6 !w-6" onClick={() => onNewNote(message.id)}>
              <FilePlus className="h-3.5 w-3.5" />
            </IconButton>
          )}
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
          {message.model && (
            <Tip label="Model that wrote this answer" side="top">
              <span className="ml-1 text-2xs text-studio-muted">{message.model}</span>
            </Tip>
          )}
        </div>
      )}
    </div>
  );
});
