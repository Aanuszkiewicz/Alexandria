import React, { useState, useRef, useEffect } from 'react';
import { 
  Send, 
  Bot, 
  User, 
  ArrowDownToLine, 
  BookOpen, 
  Layers,
  Sparkles,
  Trash2,
  Plus,
  ChevronDown,
  ChevronUp,
  PanelRightClose,
  PanelRightOpen,
  Zap,
  MessageSquare,
  FileText,
  X
} from 'lucide-react';
import { ChatMessage, CitationEvidence, ChatThread } from '../../types';
import { MarkdownMathView } from '../common/MarkdownMathView';

interface ResearchChatProps {
  threads: ChatThread[];
  activeThreadId: string;
  onSelectThread: (id: string) => void;
  onCreateThread: () => void;
  onDeleteThread: (id: string) => void;
  messages: ChatMessage[];
  onSendMessage: (query: string) => void;
  onInsertToCanvas: (text: string) => void;
  onCitationClick: (evidence: CitationEvidence) => void;
  isGenerating?: boolean;
  isRagEnabled?: boolean;
  onToggleRag?: (val: boolean) => void;
  isCollapsed?: boolean;
  onToggleCollapse?: () => void;
  referencedNote?: { id: string; title: string; content: string } | null;
  activeNote?: { id: string; title: string; content: string } | null;
  onSetReferencedNote?: (note: { id: string; title: string; content: string } | null) => void;
  onDropNoteId?: (noteId: string) => void;
  onDropArticleTitle?: (articleTitle: string) => void;
}

export const ResearchChat: React.FC<ResearchChatProps> = ({
  threads,
  activeThreadId,
  onSelectThread,
  onCreateThread,
  onDeleteThread,
  messages,
  onSendMessage,
  onInsertToCanvas,
  onCitationClick,
  isGenerating = false,
  isRagEnabled = true,
  onToggleRag,
  isCollapsed = false,
  onToggleCollapse,
  referencedNote = null,
  activeNote = null,
  onSetReferencedNote,
  onDropNoteId,
  onDropArticleTitle,
}) => {
  const [input, setInput] = useState('');
  const [isThreadDropdownOpen, setIsThreadDropdownOpen] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const dragCounterRef = useRef<number>(0);

  const handleDragEnter = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current += 1;
    if (e.dataTransfer.items && e.dataTransfer.items.length > 0) {
      setIsDragOver(true);
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'copy';
    if (!isDragOver) {
      setIsDragOver(true);
    }
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current -= 1;
    if (dragCounterRef.current <= 0) {
      dragCounterRef.current = 0;
      setIsDragOver(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current = 0;
    setIsDragOver(false);

    const noteId = e.dataTransfer.getData('text/alexandria-note-id');
    const articleTitle = e.dataTransfer.getData('text/alexandria-article-title');
    const plainText = e.dataTransfer.getData('text/plain');

    if (noteId && onDropNoteId) {
      onDropNoteId(noteId);
      return;
    }
    if (articleTitle && onDropArticleTitle) {
      onDropArticleTitle(articleTitle);
      return;
    }
    if (plainText) {
      if (plainText.startsWith('alexandria-note:') && onDropNoteId) {
        onDropNoteId(plainText.replace('alexandria-note:', ''));
      } else if (plainText.startsWith('alexandria-article:') && onDropArticleTitle) {
        onDropArticleTitle(plainText.replace('alexandria-article:', ''));
      }
    }
  };

  // Auto-scroll to bottom whenever messages update or new tokens stream in
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isGenerating]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim() || isGenerating) return;
    onSendMessage(input.trim());
    setInput('');
  };

  const activeThread = threads.find((t) => t.id === activeThreadId) || threads[0];

  // Render Collapsed Sidebar Mode
  if (isCollapsed) {
    return (
      <aside className="flex h-full w-12 flex-col items-center justify-between border-l border-studio-border bg-studio-panel py-3 select-none">
        <button
          onClick={onToggleCollapse}
          className="rounded-lg p-2 text-studio-muted hover:bg-studio-card hover:text-white transition-colors cursor-pointer"
          title="Expand Research Chat"
        >
          <PanelRightOpen className="h-4 w-4 text-amber-400" />
        </button>

        <div className="flex items-center justify-center [writing-mode:vertical-rl] rotate-180 text-xs font-bold tracking-wider text-studio-muted gap-2">
          <MessageSquare className="h-3.5 w-3.5 text-amber-400 rotate-90" />
          <span>Research Chat ({threads.length})</span>
        </div>

        <button
          onClick={onCreateThread}
          className="rounded-lg p-2 text-studio-muted hover:bg-studio-card hover:text-white transition-colors cursor-pointer"
          title="New Research Chat"
        >
          <Plus className="h-4 w-4" />
        </button>
      </aside>
    );
  }

  return (
    <aside 
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={`relative flex h-full w-[410px] flex-col border-l border-studio-border bg-studio-panel select-none transition-all ${
        isDragOver ? 'ring-2 ring-amber-500/80 bg-amber-950/20' : ''
      }`}
    >
      {/* Visual Drop Overlay */}
      {isDragOver && (
        <div className="absolute inset-0 z-50 flex flex-col items-center justify-center bg-studio-panel/95 border-2 border-dashed border-amber-500 rounded-xl p-6 text-center backdrop-blur-md pointer-events-none animate-in fade-in duration-150">
          <div className="rounded-2xl bg-amber-500/20 p-4 border border-amber-500/40 text-amber-300 mb-3 shadow-lg animate-bounce">
            <FileText className="h-8 w-8" />
          </div>
          <h4 className="text-sm font-bold text-white tracking-wide">Drop Source to Reference</h4>
          <p className="text-xs text-amber-300/80 mt-1.5 max-w-[220px]">
            Inject note or article into LLM prompt context for grounded analysis
          </p>
        </div>
      )}
      {/* Top Header */}
      <div className="flex h-12 shrink-0 items-center justify-between border-b border-studio-border px-3 bg-studio-panel/70">
        {/* Chat Thread Selector Dropdown */}
        <div className="relative">
          <button
            onClick={() => setIsThreadDropdownOpen(!isThreadDropdownOpen)}
            className="flex items-center gap-1.5 rounded-lg border border-studio-border/60 bg-studio-card/80 px-2.5 py-1 text-xs font-semibold text-white hover:bg-studio-border transition-colors cursor-pointer max-w-[200px]"
            title="Switch or create research chat thread"
          >
            <MessageSquare className="h-3.5 w-3.5 text-amber-400 shrink-0" />
            <span className="truncate">{activeThread?.title || 'Research Chat'}</span>
            {isThreadDropdownOpen ? (
              <ChevronUp className="h-3 w-3 text-studio-muted shrink-0" />
            ) : (
              <ChevronDown className="h-3 w-3 text-studio-muted shrink-0" />
            )}
          </button>

          {/* Threads Dropdown Menu */}
          {isThreadDropdownOpen && (
            <div className="absolute left-0 top-10 z-40 w-64 rounded-xl border border-studio-border bg-studio-panel p-2 shadow-2xl animate-in fade-in duration-150">
              <div className="flex items-center justify-between border-b border-studio-border/50 pb-1.5 mb-1.5 px-2">
                <span className="text-[10px] uppercase font-bold tracking-wider text-studio-muted">
                  Saved Chats ({threads.length})
                </span>
                <button
                  onClick={() => {
                    onCreateThread();
                    setIsThreadDropdownOpen(false);
                  }}
                  className="flex items-center gap-1 text-[11px] font-semibold text-amber-400 hover:text-amber-300 transition-colors cursor-pointer"
                >
                  <Plus className="h-3 w-3" />
                  <span>New Chat</span>
                </button>
              </div>

              <div className="max-h-56 overflow-y-auto space-y-1">
                {threads.map((t) => {
                  const isSelected = t.id === activeThreadId;
                  return (
                    <div
                      key={t.id}
                      onClick={() => {
                        onSelectThread(t.id);
                        setIsThreadDropdownOpen(false);
                      }}
                      className={`group flex items-center justify-between rounded-lg px-2 py-1.5 text-xs transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-amber-600/20 text-amber-300 font-semibold border border-amber-500/40'
                          : 'text-studio-text hover:bg-studio-card'
                      }`}
                    >
                      <span className="truncate flex-1 pr-2">{t.title}</span>
                      {threads.length > 1 && (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteThread(t.id);
                          }}
                          className="opacity-40 group-hover:opacity-100 text-studio-muted hover:text-red-400 p-0.5 rounded transition-all cursor-pointer"
                          title="Permanently delete chat"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Right Header Actions */}
        <div className="flex items-center gap-1.5">
          {/* RAG Mode Toggle Pill */}
          <button
            onClick={() => onToggleRag?.(!isRagEnabled)}
            className={`flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10px] font-semibold transition-all cursor-pointer border ${
              isRagEnabled
                ? 'bg-amber-500/15 text-amber-300 border-amber-500/30 hover:bg-amber-500/25'
                : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30 hover:bg-emerald-500/25'
            }`}
            title={isRagEnabled ? 'Click to switch to Direct LLM mode' : 'Click to enable RAG Grounding'}
          >
            {isRagEnabled ? (
              <>
                <Layers className="h-3 w-3" />
                <span>RAG: Grounded</span>
              </>
            ) : (
              <>
                <Zap className="h-3 w-3" />
                <span>Direct LLM</span>
              </>
            )}
          </button>

          {/* Clear Current Chat Thread */}
          {messages.length > 0 && (
            <button
              onClick={() => onDeleteThread(activeThreadId)}
              className="rounded-lg p-1.5 text-studio-muted hover:bg-studio-card hover:text-red-400 transition-colors cursor-pointer"
              title="Clear/delete current chat messages"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}

          {/* Collapse Panel Button */}
          <button
            onClick={onToggleCollapse}
            className="rounded-lg p-1.5 text-studio-muted hover:bg-studio-card hover:text-white transition-colors cursor-pointer"
            title="Collapse Research Chat"
          >
            <PanelRightClose className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Messages Scroll Area */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center p-6 text-center select-none text-studio-muted">
            <div className="mb-3 rounded-2xl bg-amber-500/10 p-3.5 border border-amber-500/20 text-amber-400">
              <Sparkles className="h-6 w-6" />
            </div>
            <h3 className="text-sm font-semibold text-white">
              {isRagEnabled ? 'Evidence-Grounded Synthesis' : 'Direct Neural Conversation'}
            </h3>
            <p className="mt-1 text-xs max-w-[260px] leading-relaxed">
              {isRagEnabled 
                ? 'Ask complex questions to retrieve verified Wikipedia passages, compare claims, and synthesize evidence.' 
                : 'Direct parametric conversation without vector database lookups. Fast responses straight from neural weights.'}
            </p>
          </div>
        ) : (
          messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex flex-col rounded-xl p-3 text-xs leading-relaxed border ${
                msg.role === 'user'
                  ? 'border-amber-500/30 bg-amber-950/20 text-studio-text ml-6'
                  : 'border-studio-border bg-studio-card text-gray-200 mr-2'
              }`}
            >
              <div className="flex items-center justify-between mb-1.5 font-semibold text-[11px] text-studio-muted">
                <div className="flex items-center gap-2">
                  {msg.role === 'user' ? (
                    <>
                      <User className="h-3.5 w-3.5 text-amber-400" />
                      <span>Researcher</span>
                    </>
                  ) : (
                    <>
                      <Bot className="h-3.5 w-3.5 text-amber-400" />
                      <span>{isRagEnabled ? 'Grounded Assistant' : 'Assistant (Direct Mode)'}</span>
                    </>
                  )}
                </div>

                {/* Referenced Note Badge in User Message */}
                {msg.referencedNoteTitle && (
                  <span className="flex items-center gap-1 rounded bg-amber-500/20 border border-amber-500/40 px-2 py-0.5 text-[9px] text-amber-200">
                    <FileText className="h-2.5 w-2.5 text-amber-400" />
                    <span className="truncate max-w-[120px]">{msg.referencedNoteTitle}</span>
                  </span>
                )}
              </div>

              {msg.role === 'assistant' ? (
                <MarkdownMathView
                  content={msg.content}
                  evidenceRegistry={msg.sources ? Object.fromEntries(msg.sources.map((s) => [s.index, s])) : {}}
                  onCitationClick={onCitationClick}
                  className="text-xs"
                />
              ) : (
                <div className="whitespace-pre-wrap select-text">{msg.content}</div>
              )}

              {/* Render Sources Used if RAG was active */}
              {msg.sources && msg.sources.length > 0 && (
                <div className="mt-3 border-t border-studio-border/60 pt-2">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-studio-muted flex items-center gap-1 mb-1">
                    <BookOpen className="h-3 w-3 text-amber-400" />
                    Sources Used:
                  </span>
                  <div className="space-y-1">
                    {msg.sources.map((src) => (
                      <button
                        key={src.index}
                        onClick={() => onCitationClick(src)}
                        className="flex w-full items-center justify-between rounded px-1.5 py-1 text-[11px] text-studio-muted hover:bg-studio-panel hover:text-studio-text transition-all text-left cursor-pointer"
                      >
                        <span className="truncate">
                          • [{src.index}] {src.articleTitle} § {src.sectionPath}
                        </span>
                        <span className="ml-1 text-[9px] text-amber-400/80">RRF {src.score.toFixed(3)}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Insert to Canvas Action */}
              {msg.role === 'assistant' && (
                <div className="mt-3 pt-2 border-t border-studio-border/50 flex justify-end">
                  <button
                    onClick={() => onInsertToCanvas(msg.content)}
                    className="flex items-center gap-1 text-[11px] font-medium text-amber-400 hover:text-amber-300 transition-all cursor-pointer"
                  >
                    <ArrowDownToLine className="h-3 w-3" />
                    Insert into Canvas
                  </button>
                </div>
              )}
            </div>
          ))
        )}

        {isGenerating && (
          <div className="flex items-center gap-2 p-3 text-xs text-studio-muted italic rounded-xl border border-studio-border/50 bg-studio-card/30">
            <Sparkles className="h-3.5 w-3.5 animate-spin text-amber-400" />
            <span>
              {isRagEnabled 
                ? 'Retrieving dual-path sources & synthesizing grounded response...' 
                : 'Generating direct LLM completion...'}
            </span>
          </div>
        )}

        {/* Scroll anchor */}
        <div ref={messagesEndRef} />
      </div>

      {/* Input Bar with Note Context Chip */}
      <form onSubmit={handleSubmit} className="border-t border-studio-border p-3 bg-studio-panel">
        {/* Attached Note Context Chip */}
        {referencedNote ? (
          <div className="mb-2 flex items-center justify-between rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-xs text-amber-200 animate-in fade-in duration-150">
            <div className="flex items-center gap-1.5 truncate">
              <FileText className="h-3.5 w-3.5 text-amber-400 shrink-0" />
              <span className="font-semibold text-amber-300 text-[11px]">Referencing:</span>
              <span className="truncate font-medium text-white text-[11px] max-w-[170px]">{referencedNote.title}</span>
              <span className="text-[9px] text-amber-300/80 bg-amber-500/20 px-1 py-0.2 rounded shrink-0">
                ~{Math.round(referencedNote.content.length / 4)} tok
              </span>
            </div>
            <button
              type="button"
              onClick={() => onSetReferencedNote && onSetReferencedNote(null)}
              className="text-amber-400/70 hover:text-amber-100 ml-1 p-0.5 rounded cursor-pointer transition-colors"
              title="Detach note context"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : activeNote ? (
          <div className="mb-2 flex items-center justify-between text-[11px] text-studio-muted">
            <button
              type="button"
              onClick={() => onSetReferencedNote && onSetReferencedNote(activeNote)}
              className="flex items-center gap-1.5 text-studio-muted hover:text-amber-300 transition-colors cursor-pointer group"
              title="Include open note in prompt context"
            >
              <FileText className="h-3 w-3 text-amber-400/70 group-hover:text-amber-300" />
              <span>Reference open note: <strong className="text-white font-normal truncate max-w-[130px] inline-block align-bottom">{activeNote.title}</strong></span>
            </button>
            <span className="text-[10px] text-studio-muted/50 hidden sm:inline">or drag note here</span>
          </div>
        ) : null}

        <div className="flex items-center gap-2 rounded-xl border border-studio-border bg-studio-bg px-3 py-2 focus-within:border-amber-500 transition-all">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={
              referencedNote
                ? `Ask about "${referencedNote.title}"...`
                : isRagEnabled 
                  ? 'Ask research question or verify with Wikipedia...' 
                  : 'Ask anything (Direct LLM mode)...'
            }
            className="flex-1 bg-transparent text-xs text-studio-text outline-none placeholder:text-studio-muted"
            disabled={isGenerating}
          />
          <button
            type="submit"
            disabled={!input.trim() || isGenerating}
            className="rounded p-1 text-amber-400 hover:bg-studio-card disabled:opacity-40 cursor-pointer transition-colors"
          >
            <Send className="h-4 w-4" />
          </button>
        </div>
      </form>
    </aside>
  );
};
