import React, { useState } from 'react';
import { 
  Sparkles, 
  CheckCircle2, 
  Quote, 
  FileEdit,
  Code
} from 'lucide-react';
import { CitationEvidence } from '../../types';

interface NotebookCanvasProps {
  content: string;
  onChange: (newContent: string) => void;
  onCitationClick: (evidence: CitationEvidence) => void;
  evidenceRegistry: Record<number, CitationEvidence>;
  onSynthesize: () => void;
}

export const NotebookCanvas: React.FC<NotebookCanvasProps> = ({
  content,
  onChange,
  onCitationClick,
  evidenceRegistry,
  onSynthesize,
}) => {
  const [isEditingSource, setIsEditingSource] = useState(false);
  // Render text and replace [1], [2] with interactive badge chips
  const renderFormattedContent = () => {
    const lines = content.split('\n');

    return lines.map((line, lineIdx) => {
      if (line.startsWith('# ')) {
        return <h1 key={lineIdx} className="text-2xl font-bold text-white mb-3 mt-4">{line.replace('# ', '')}</h1>;
      }
      if (line.startsWith('## ')) {
        return <h2 key={lineIdx} className="text-xl font-semibold text-blue-200 mb-2 mt-4">{line.replace('## ', '')}</h2>;
      }
      if (line.startsWith('### ')) {
        return <h3 key={lineIdx} className="text-lg font-medium text-gray-200 mb-2 mt-3">{line.replace('### ', '')}</h3>;
      }

      // Match [1], [2], etc.
      const parts = line.split(/(\[\d+\])/g);

      return (
        <p key={lineIdx} className="mb-3 leading-relaxed text-gray-300">
          {parts.map((part, partIdx) => {
            const match = part.match(/^\[(\d+)\]$/);
            if (match) {
              const num = parseInt(match[1], 10);
              const evidence = evidenceRegistry[num];
              return (
                <button
                  key={partIdx}
                  onClick={() => evidence && onCitationClick(evidence)}
                  title={evidence ? `${evidence.articleTitle} § ${evidence.sectionPath}` : `Source [${num}]`}
                  className="citation-chip"
                >
                  [{num}]
                </button>
              );
            }
            return <span key={partIdx}>{part}</span>;
          })}
        </p>
      );
    });
  };

  return (
    <main className="flex h-full flex-1 flex-col bg-studio-bg overflow-hidden">
      {/* Editor Top Bar */}
      <div className="flex h-12 items-center justify-between border-b border-studio-border bg-studio-panel/50 px-6">
        <div className="flex items-center gap-2 text-xs text-studio-muted">
          <FileEdit className="h-4 w-4 text-blue-400" />
          <span className="font-medium text-studio-text">Panel 2: Notebook Canvas</span>
          <span>•</span>
          <span>TipTap Markdown Canvas</span>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => setIsEditingSource(!isEditingSource)}
            className="flex items-center gap-1.5 rounded-md border border-studio-border bg-studio-card px-2.5 py-1 text-xs text-studio-text hover:bg-studio-border transition-all"
          >
            <Code className="h-3 w-3 text-blue-400" />
            {isEditingSource ? 'View Grounded' : 'Edit Source'}
          </button>
          <button
            onClick={() => alert("Citation extraction triggered on active note")}
            className="flex items-center gap-1.5 rounded-md border border-studio-border bg-studio-card px-2.5 py-1 text-xs text-studio-text hover:bg-studio-border transition-all"
          >
            <Quote className="h-3 w-3 text-blue-400" />
            Extract Citation
          </button>
          <button
            onClick={() => alert("Verification triggered: checking assertions against local index")}
            className="flex items-center gap-1.5 rounded-md border border-studio-border bg-studio-card px-2.5 py-1 text-xs text-studio-text hover:bg-studio-border transition-all"
          >
            <CheckCircle2 className="h-3 w-3 text-emerald-400" />
            Verify Claim
          </button>
          <button
            onClick={onSynthesize}
            className="flex items-center gap-1.5 rounded-md bg-blue-600 px-3 py-1 text-xs font-semibold text-white hover:bg-blue-500 shadow-sm transition-all"
          >
            <Sparkles className="h-3 w-3" />
            ⚡ Synthesize
          </button>
        </div>
      </div>

      {/* Editor Surface */}
      <div className="flex-1 overflow-y-auto p-8 max-w-4xl mx-auto w-full">
        <div className="min-h-full rounded-xl border border-studio-border bg-studio-panel/30 p-8 shadow-sm">
          {isEditingSource ? (
            <textarea
              value={content}
              onChange={(e) => onChange(e.target.value)}
              className="h-[600px] w-full resize-none bg-transparent font-mono text-sm leading-relaxed text-gray-200 outline-none"
              placeholder="Write Markdown notes with [[WikiLinks]] and [1] citations..."
            />
          ) : (
            renderFormattedContent()
          )}
        </div>
      </div>
    </main>
  );
};
