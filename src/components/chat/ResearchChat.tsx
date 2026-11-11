import React, { useState } from 'react';
import { 
  Send, 
  Bot, 
  User, 
  ArrowDownToLine, 
  BookOpen, 
  Layers,
  Sparkles
} from 'lucide-react';
import { ChatMessage, CitationEvidence } from '../../types';

interface ResearchChatProps {
  messages: ChatMessage[];
  onSendMessage: (query: string) => void;
  onInsertToCanvas: (text: string) => void;
  onCitationClick: (evidence: CitationEvidence) => void;
  isGenerating?: boolean;
  isRagEnabled?: boolean;
  onToggleRag?: (val: boolean) => void;
}

export const ResearchChat: React.FC<ResearchChatProps> = ({
  messages,
  onSendMessage,
  onInsertToCanvas,
  onCitationClick,
  isGenerating = false,
  isRagEnabled = true,
  onToggleRag,
}) => {
  const [input, setInput] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim() || isGenerating) return;
    onSendMessage(input.trim());
    setInput('');
  };

  return (
    <aside className="flex h-full w-96 flex-col border-l border-studio-border bg-studio-panel select-none">
      {/* Header */}
      <div className="flex h-12 items-center justify-between border-b border-studio-border px-4 bg-studio-panel/50">
        <div className="flex items-center gap-2">
          <Bot className="h-4 w-4 text-blue-400" />
          <h2 className="text-xs font-bold uppercase tracking-wider text-studio-muted">
            Research Chat
          </h2>
        </div>
        <button
          onClick={() => onToggleRag?.(!isRagEnabled)}
          className={`flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[10px] font-semibold transition-all cursor-pointer border ${
            isRagEnabled
              ? 'bg-blue-500/10 text-blue-300 border-blue-500/30 hover:bg-blue-500/20'
              : 'bg-amber-500/10 text-amber-300 border-amber-500/30 hover:bg-amber-500/20'
          }`}
          title={isRagEnabled ? 'Click to disable RAG (direct mode)' : 'Click to enable RAG (grounded mode)'}
        >
          <Layers className="h-3 w-3" />
          <span>{isRagEnabled ? 'RAG: Grounded' : 'RAG: Disabled'}</span>
        </button>
      </div>

      {/* Messages List */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {messages.map((msg) => (
          <div
            key={msg.id}
            className={`flex flex-col rounded-xl p-3 text-xs leading-relaxed border ${
              msg.role === 'user'
                ? 'border-blue-500/30 bg-blue-900/10 text-studio-text ml-6'
                : 'border-studio-border bg-studio-card text-gray-200 mr-2'
            }`}
          >
            <div className="flex items-center gap-2 mb-1.5 font-semibold text-[11px] text-studio-muted">
              {msg.role === 'user' ? (
                <>
                  <User className="h-3.5 w-3.5 text-blue-400" />
                  <span>Researcher</span>
                </>
              ) : (
                <>
                  <Bot className="h-3.5 w-3.5 text-blue-400" />
                  <span>Grounded Assistant</span>
                </>
              )}
            </div>

            <div className="whitespace-pre-wrap">{msg.content}</div>

            {/* Render Sources Used */}
            {msg.sources && msg.sources.length > 0 && (
              <div className="mt-3 border-t border-studio-border/60 pt-2">
                <span className="text-[10px] font-bold uppercase tracking-wider text-studio-muted flex items-center gap-1 mb-1">
                  <BookOpen className="h-3 w-3 text-blue-400" />
                  Sources Used:
                </span>
                <div className="space-y-1">
                  {msg.sources.map((src) => (
                    <button
                      key={src.index}
                      onClick={() => onCitationClick(src)}
                      className="flex w-full items-center justify-between rounded px-1.5 py-1 text-[11px] text-studio-muted hover:bg-studio-panel hover:text-studio-text transition-all text-left"
                    >
                      <span className="truncate">
                        • [{src.index}] {src.articleTitle} § {src.sectionPath}
                      </span>
                      <span className="ml-1 text-[9px] text-blue-400/80">RRF {src.score.toFixed(3)}</span>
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
                  className="flex items-center gap-1 text-[11px] font-medium text-blue-400 hover:text-blue-300 transition-all"
                >
                  <ArrowDownToLine className="h-3 w-3" />
                  Insert into Canvas
                </button>
              </div>
            )}
          </div>
        ))}

        {isGenerating && (
          <div className="flex items-center gap-2 p-3 text-xs text-studio-muted italic">
            <Sparkles className="h-3.5 w-3.5 animate-spin text-blue-400" />
            Synthesizing grounded response via local sidecar...
          </div>
        )}
      </div>

      {/* Input Bar */}
      <form onSubmit={handleSubmit} className="border-t border-studio-border p-3 bg-studio-panel">
        {!isRagEnabled && (
          <div className="mb-2 flex items-center justify-between rounded bg-amber-500/10 px-2 py-1 text-[10px] text-amber-300 border border-amber-500/20">
            <span>RAG is disabled: Answering directly without vector search.</span>
            <button
              type="button"
              onClick={() => onToggleRag?.(true)}
              className="underline hover:text-white font-medium cursor-pointer"
            >
              Enable
            </button>
          </div>
        )}
        <div className="flex items-center gap-2 rounded-lg border border-studio-border bg-studio-bg px-3 py-2 focus-within:border-blue-500 transition-all">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask research question or verify..."
            className="flex-1 bg-transparent text-xs text-studio-text outline-none placeholder:text-studio-muted"
            disabled={isGenerating}
          />
          <button
            type="submit"
            disabled={!input.trim() || isGenerating}
            className="rounded p-1 text-blue-400 hover:bg-studio-card disabled:opacity-40"
          >
            <Send className="h-4 w-4" />
          </button>
        </div>
      </form>
    </aside>
  );
};
