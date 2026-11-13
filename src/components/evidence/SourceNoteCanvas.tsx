import React, { useState } from 'react';
import { 
  BookOpen, 
  Bookmark, 
  Copy, 
  Check, 
  FilePlus, 
  MessageSquare, 
  Layers, 
  Tag,
  Hash,
  List,
  Sparkles,
  ExternalLink
} from 'lucide-react';
import { CitationEvidence, FullArticleRecord } from '../../types';

interface SourceNoteCanvasProps {
  title: string;
  sectionPath?: string;
  evidence?: CitationEvidence;
  fullArticle?: FullArticleRecord;
  mode: 'passage' | 'full';
  onModeChange: (mode: 'passage' | 'full') => void;
  onPinArticle: (title: string) => void;
  isPinned: boolean;
  onInsertToNote: (text: string) => void;
  onAskChat: (query: string) => void;
}

export const SourceNoteCanvas: React.FC<SourceNoteCanvasProps> = ({
  title,
  sectionPath,
  evidence,
  fullArticle,
  mode,
  onModeChange,
  onPinArticle,
  isPinned,
  onInsertToNote,
  onAskChat,
}) => {
  const [copiedType, setCopiedType] = useState<'text' | 'citation' | null>(null);
  const [activeSectionId, setActiveSectionId] = useState<number | null>(null);

  const handleCopyText = (text: string, type: 'text' | 'citation') => {
    navigator.clipboard.writeText(text);
    setCopiedType(type);
    setTimeout(() => setCopiedType(null), 2000);
  };

  const handleInsertExcerpt = () => {
    const textToInsert = evidence 
      ? `\n\n> "${evidence.text}"\n> — [[${title}]] (${evidence.sectionPath || 'Overview'})\n`
      : `\n\n[[${title}]]\n`;
    onInsertToNote(textToInsert);
  };

  const sections = fullArticle?.sections || [];

  return (
    <div className="flex flex-1 flex-col overflow-y-auto px-8 py-6 bg-studio-bg select-text">
      <div className="mx-auto max-w-3xl w-full space-y-6">
        {/* Document Header & Metadata Pills */}
        <div className="border-b border-studio-border/60 pb-5">
          <div className="flex items-center gap-2 mb-2 flex-wrap">
            <span className="inline-flex items-center gap-1 rounded bg-studio-card border border-studio-border/60 px-2 py-0.5 text-[10px] font-mono text-studio-muted">
              <BookOpen className="h-3 w-3 text-amber-400" />
              <span>Wikipedia Corpus</span>
            </span>

            {evidence && (
              <span className="inline-flex items-center gap-1 rounded bg-amber-500/10 border border-amber-500/20 px-2 py-0.5 text-[10px] font-mono text-amber-300">
                <Hash className="h-3 w-3" />
                <span>Citation [{evidence.index}]</span>
              </span>
            )}

            {evidence && (
              <span className="inline-flex items-center gap-1 rounded bg-studio-card border border-studio-border/60 px-2 py-0.5 text-[10px] font-mono text-studio-muted">
                <Layers className="h-3 w-3 text-emerald-400" />
                <span>{evidence.stratum === 0 ? 'Stratum A (Deep)' : 'Stratum B (Lead)'}</span>
              </span>
            )}

            {evidence && (
              <span className="inline-flex items-center gap-1 rounded bg-studio-card border border-studio-border/60 px-2 py-0.5 text-[10px] font-mono text-studio-muted">
                <Tag className="h-3 w-3 text-amber-400" />
                <span>RRF: {evidence.score.toFixed(4)}</span>
              </span>
            )}
          </div>

          <h1 className="text-2xl font-bold tracking-tight text-white">
            {title}
          </h1>
          <p className="mt-1 text-xs text-studio-muted">
            {sectionPath ? `Section: ${sectionPath}` : 'Full encyclopedia document'}
          </p>
        </div>

        {/* VIEW MODE 1: GROUNDED PASSAGE EXCERPT */}
          <div className="border-b border-studio-border/60 pb-5">
            <div className="flex items-center gap-2 mb-2">
              <span className="inline-flex items-center gap-1 rounded bg-studio-card border border-studio-border/60 px-2 py-0.5 text-[10px] font-mono text-studio-muted">
                <BookOpen className="h-3 w-3 text-amber-400" />
                <span>Wikipedia Corpus</span>
              </span>

              {evidence && (
                <span className="inline-flex items-center gap-1 rounded bg-amber-500/10 border border-amber-500/20 px-2 py-0.5 text-[10px] font-mono text-amber-300">
                  <Hash className="h-3 w-3" />
                  <span>Citation [{evidence.index}]</span>
                </span>
              )}

              {evidence && (
                <span className="inline-flex items-center gap-1 rounded bg-studio-card border border-studio-border/60 px-2 py-0.5 text-[10px] font-mono text-studio-muted">
                  <Layers className="h-3 w-3 text-emerald-400" />
                  <span>{evidence.stratum === 0 ? 'Stratum A (Deep)' : 'Stratum B (Lead)'}</span>
                </span>
              )}

              {evidence && (
                <span className="inline-flex items-center gap-1 rounded bg-studio-card border border-studio-border/60 px-2 py-0.5 text-[10px] font-mono text-studio-muted">
                  <Tag className="h-3 w-3 text-amber-400" />
                  <span>RRF: {evidence.score.toFixed(4)}</span>
                </span>
              )}
            </div>

            <h1 className="text-2xl font-bold tracking-tight text-white">
              {title}
            </h1>
            <p className="mt-1 text-xs text-studio-muted">
              {sectionPath ? `Section: ${sectionPath}` : 'Full encyclopedia document'}
            </p>
          </div>

          {/* VIEW MODE 1: GROUNDED PASSAGE EXCERPT */}
          {mode === 'passage' && evidence && (
            <div className="space-y-6 animate-in fade-in duration-150">
              <div className="rounded-xl border border-amber-500/30 bg-studio-card/40 p-6 shadow-sm">
                <div className="flex items-center justify-between mb-3 text-xs text-amber-400 font-semibold">
                  <span className="flex items-center gap-1.5">
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>Cited Evidence Passage</span>
                  </span>
                  <span className="text-[11px] text-studio-muted font-mono">
                    Chunk {evidence.chunkId}
                  </span>
                </div>

                <div className="text-base leading-relaxed text-gray-200 font-serif whitespace-pre-line border-l-2 border-amber-500 pl-4 py-1">
                  {evidence.text}
                </div>

                <div className="mt-5 flex items-center justify-between pt-4 border-t border-studio-border/40 text-xs">
                  <button
                    onClick={() => onModeChange('full')}
                    className="flex items-center gap-1.5 text-amber-400 hover:text-amber-300 font-medium transition-colors cursor-pointer"
                  >
                    <span>Read complete stitched article ({sections.length} sections)</span>
                    <ExternalLink className="h-3.5 w-3.5" />
                  </button>

                  <button
                    onClick={() => handleCopyText(evidence.text, 'text')}
                    className="flex items-center gap-1 text-studio-muted hover:text-studio-text transition-colors cursor-pointer"
                  >
                    {copiedType === 'text' ? (
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    <span>{copiedType === 'text' ? 'Copied' : 'Copy passage'}</span>
                  </button>
                </div>
              </div>

              {/* Quick Actions Panel */}
              <div className="rounded-xl border border-studio-border bg-studio-card/20 p-4">
                <h3 className="text-xs font-bold uppercase tracking-wider text-studio-muted mb-2">
                  Source Actions
                </h3>
                <div className="flex flex-wrap gap-2 text-xs">
                  <button
                    onClick={handleInsertExcerpt}
                    className="flex items-center gap-1.5 rounded-lg border border-studio-border bg-studio-card px-3 py-1.5 text-studio-text hover:bg-studio-border transition-colors cursor-pointer"
                  >
                    <FilePlus className="h-3.5 w-3.5 text-emerald-400" />
                    <span>Insert Excerpt to Note</span>
                  </button>
                  <button
                    onClick={() => onPinArticle(title)}
                    className="flex items-center gap-1.5 rounded-lg border border-studio-border bg-studio-card px-3 py-1.5 text-studio-text hover:bg-studio-border transition-colors cursor-pointer"
                  >
                    <Bookmark className="h-3.5 w-3.5 text-amber-400" />
                    <span>{isPinned ? 'Remove Pin' : 'Pin to Research Scope'}</span>
                  </button>
                  <button
                    onClick={() => onAskChat(`Explain the significance of "${evidence.text.slice(0, 80)}..." in [[${title}]]`)}
                    className="flex items-center gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-amber-300 hover:bg-amber-500/20 transition-colors cursor-pointer"
                  >
                    <MessageSquare className="h-3.5 w-3.5" />
                    <span>Explain in Chat</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* VIEW MODE 2: FULL STITCHED ARTICLE WITH SECTIONS */}
          {(mode === 'full' || !evidence) && (
            <div className="space-y-6 animate-in fade-in duration-150">
              {/* Quick Table of Contents Pill Bar */}
              {sections.length > 1 && (
                <div className="rounded-xl border border-studio-border bg-studio-card/30 p-3 mb-6">
                  <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-studio-muted mb-2">
                    <span className="flex items-center gap-1.5">
                      <List className="h-3.5 w-3.5 text-amber-400" />
                      Table of Contents ({sections.length} Sections)
                    </span>
                    <span className="text-[10px] text-studio-muted/70 font-normal">Jump to section</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto pr-1">
                    {sections.map((sec, idx) => (
                      <button
                        key={idx}
                        onClick={() => {
                          setActiveSectionId(idx);
                          const el = document.getElementById(`section-${idx}`);
                          el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                        }}
                        className={`rounded-md px-2 py-0.5 text-xs transition-colors cursor-pointer border ${
                          activeSectionId === idx
                            ? 'bg-amber-500/20 text-amber-300 border-amber-500/40 font-semibold'
                            : 'border-studio-border/50 bg-studio-bg text-studio-muted hover:text-white hover:border-studio-border'
                        }`}
                      >
                        {sec.sectionPath || `Section ${idx + 1}`}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Article Content Stream */}
              {sections.length === 0 ? (
                <div className="rounded-xl border border-studio-border bg-studio-card/30 p-6 text-sm text-studio-muted">
                  <p className="whitespace-pre-line leading-relaxed text-gray-300">
                    {fullArticle?.fullText || evidence?.text || 'Loading article content from local index...'}
                  </p>
                </div>
              ) : (
                sections.map((sec, idx) => (
                  <article
                    key={idx}
                    id={`section-${idx}`}
                    className="rounded-xl border border-studio-border/70 bg-studio-card/20 p-5 space-y-3 transition-colors hover:border-studio-border"
                  >
                    <div className="flex items-center justify-between border-b border-studio-border/40 pb-2">
                      <h2 className="text-sm font-bold text-white flex items-center gap-2">
                        <span className="text-[11px] font-mono text-amber-400 bg-amber-500/10 px-1.5 py-0.2 rounded">
                          § {idx + 1}
                        </span>
                        <span>{sec.sectionPath || 'Overview'}</span>
                      </h2>
                      <span className="text-[10px] text-studio-muted font-mono">
                        Section {idx + 1}
                      </span>
                    </div>

                    <p className="text-sm leading-relaxed text-gray-300 whitespace-pre-line font-sans">
                      {sec.text}
                    </p>

                    <div className="pt-2 flex items-center justify-end gap-2 text-xs">
                      <button
                        onClick={() => onInsertToNote(`\n\n> "${sec.text.slice(0, 200)}..."\n> — [[${title}]] (${sec.sectionPath})\n`)}
                        className="flex items-center gap-1 text-[11px] text-studio-muted hover:text-emerald-400 transition-colors cursor-pointer"
                        title="Insert this section excerpt into your note"
                      >
                        <FilePlus className="h-3 w-3" />
                        <span>Insert Section</span>
                      </button>
                      <button
                        onClick={() => handleCopyText(sec.text, 'text')}
                        className="flex items-center gap-1 text-[11px] text-studio-muted hover:text-white transition-colors cursor-pointer"
                        title="Copy section text"
                      >
                        <Copy className="h-3 w-3" />
                        <span>Copy</span>
                      </button>
                    </div>
                  </article>
                ))
              )}
            </div>
          )}
        </div>
      </div>
  );
};