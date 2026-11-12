import React from 'react';
import { X, BookOpen, ExternalLink, Bookmark } from 'lucide-react';
import { CitationEvidence } from '../../types';

interface EvidenceCardProps {
  evidence: CitationEvidence | null;
  onClose: () => void;
  onPinArticle?: (title: string) => void;
  onOpenFullArticle?: (title: string) => void;
}

export const EvidenceCard: React.FC<EvidenceCardProps> = ({
  evidence,
  onClose,
  onPinArticle,
  onOpenFullArticle,
}) => {
  if (!evidence) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className="relative w-full max-w-xl rounded-xl border border-studio-border bg-studio-panel p-6 shadow-2xl animate-in fade-in zoom-in-95 duration-150">
        <div className="flex items-start justify-between border-b border-studio-border pb-4">
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-full bg-blue-500/20 text-xs font-bold text-blue-400">
              [{evidence.index}]
            </span>
            <div>
              <h3 className="text-base font-semibold text-studio-text flex items-center gap-2">
                <BookOpen className="h-4 w-4 text-blue-400" />
                {evidence.articleTitle}
              </h3>
              <p className="text-xs text-studio-muted">
                {evidence.sectionPath || 'Overview'}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-studio-muted hover:bg-studio-card hover:text-studio-text"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="my-4 max-h-72 overflow-y-auto rounded-lg bg-studio-bg p-4 text-sm leading-relaxed text-gray-300 border border-studio-border/50">
          {evidence.text}
        </div>

        <div className="flex items-center justify-between pt-2 text-xs text-studio-muted">
          <div className="flex items-center gap-3">
            <span>Stratum: {evidence.stratum === 0 ? 'A (Deep Index)' : 'B (Lead Only)'}</span>
            <span>•</span>
            <span>RRF Score: {evidence.score.toFixed(4)}</span>
          </div>
          <div className="flex gap-2">
            {onPinArticle && (
              <button
                onClick={() => onPinArticle(evidence.articleTitle)}
                className="flex items-center gap-1.5 rounded-md bg-studio-card px-2.5 py-1.5 text-xs font-medium text-studio-text hover:bg-studio-border"
              >
                <Bookmark className="h-3.5 w-3.5 text-blue-400" />
                Pin Article
              </button>
            )}
            <button
              onClick={() => {
                if (onOpenFullArticle) {
                  onOpenFullArticle(evidence.articleTitle);
                }
              }}
              className="flex items-center gap-1.5 rounded-md bg-blue-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-blue-500 cursor-pointer shadow-sm transition-all"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Full Article
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
