import React from 'react';
import { X, BookOpen, Bookmark, Copy, Check } from 'lucide-react';
import { FullArticleRecord } from '../../types';

interface FullArticleModalProps {
  article: FullArticleRecord | null;
  isOpen: boolean;
  onClose: () => void;
  onPinArticle?: (title: string) => void;
  isPinned?: boolean;
}

export const FullArticleModal: React.FC<FullArticleModalProps> = ({
  article,
  isOpen,
  onClose,
  onPinArticle,
  isPinned = false,
}) => {
  const [copied, setCopied] = React.useState(false);

  if (!isOpen || !article) return null;

  const handleCopyText = () => {
    navigator.clipboard.writeText(article.fullText);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4 animate-in fade-in duration-150 select-none">
      <div 
        className="relative flex h-[700px] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-studio-border bg-studio-panel shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Header */}
        <div className="flex h-14 shrink-0 items-center justify-between border-b border-studio-border bg-studio-card/80 px-6">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-500/10 border border-blue-500/20 text-blue-400 shrink-0">
              <BookOpen className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-white truncate flex items-center gap-2">
                <span>{article.title}</span>
                <span className="text-[10px] font-semibold text-blue-400 bg-blue-500/10 border border-blue-500/20 px-1.5 py-0.2 rounded font-mono">
                  Full Article Record
                </span>
              </h2>
              <p className="text-[11px] text-studio-muted truncate">
                {article.sections.length} indexed section{article.sections.length === 1 ? '' : 's'} in local knowledge repository
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {onPinArticle && (
              <button
                onClick={() => onPinArticle(article.title)}
                disabled={isPinned}
                className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer border ${
                  isPinned
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400'
                    : 'border-studio-border bg-studio-card text-studio-text hover:bg-studio-border'
                }`}
                title="Pin this article to prioritize in dual-path search (+0.05)"
              >
                <Bookmark className="h-3.5 w-3.5" />
                <span>{isPinned ? 'Pinned' : 'Pin Source'}</span>
              </button>
            )}

            <button
              onClick={handleCopyText}
              className="flex items-center gap-1.5 rounded-lg border border-studio-border bg-studio-card px-2.5 py-1 text-xs text-studio-text hover:bg-studio-border transition-colors cursor-pointer"
              title="Copy entire article markdown to clipboard"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                  <span className="text-emerald-400">Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5 text-studio-muted" />
                  <span>Copy</span>
                </>
              )}
            </button>

            <button
              onClick={onClose}
              className="rounded-lg p-1.5 text-studio-muted hover:bg-studio-border hover:text-white transition-colors cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Content Body - Smooth Reading Experience */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {article.sections.map((section, idx) => (
            <div 
              key={idx} 
              className="rounded-xl border border-studio-border/60 bg-studio-card/40 p-4 space-y-2 hover:border-studio-border transition-colors"
            >
              <div className="flex items-center justify-between border-b border-studio-border/40 pb-2">
                <span className="text-xs font-bold text-blue-300 font-mono">
                  § {section.sectionPath || 'Overview'}
                </span>
                <span className="text-[10px] text-studio-muted">
                  Section {idx + 1} of {article.sections.length}
                </span>
              </div>
              <p className="text-xs leading-relaxed text-gray-200 whitespace-pre-wrap select-text">
                {section.text}
              </p>
            </div>
          ))}
        </div>

        {/* Footer */}
        <div className="flex h-10 shrink-0 items-center justify-between border-t border-studio-border bg-studio-card/50 px-6 text-[11px] text-studio-muted">
          <span>Local zero-network encyclopedia cache</span>
          <span className="text-blue-400 font-medium">Alexandria Knowledge Engine</span>
        </div>
      </div>
    </div>
  );
};
