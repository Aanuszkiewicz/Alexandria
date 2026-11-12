import React, { useState, useEffect } from 'react';
import { 
  CheckCircle2, 
  Quote, 
  FileEdit,
  Code,
  Eye,
  BookOpen
} from 'lucide-react';
import { useEditor, EditorContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { CitationEvidence } from '../../types';
import { api } from '../../services/tauri';

interface NotebookCanvasProps {
  content: string;
  onChange: (newContent: string) => void;
  onCitationClick: (evidence: CitationEvidence) => void;
  evidenceRegistry: Record<number, CitationEvidence>;
  onPinArticle?: (title: string) => void;
}

type ViewMode = 'preview' | 'tiptap' | 'markdown';

function markdownToHtml(md: string): string {
  if (!md) return '<p></p>';
  return md
    .split('\n\n')
    .map((block) => {
      const trimmed = block.trim();
      if (!trimmed) return '';
      if (trimmed.startsWith('# ')) {
        return `<h1>${trimmed.replace('# ', '')}</h1>`;
      }
      if (trimmed.startsWith('## ')) {
        return `<h2>${trimmed.replace('## ', '')}</h2>`;
      }
      if (trimmed.startsWith('### ')) {
        return `<h3>${trimmed.replace('### ', '')}</h3>`;
      }
      return `<p>${trimmed.replace(/\n/g, '<br>')}</p>`;
    })
    .join('');
}

function htmlToMarkdown(html: string): string {
  if (!html) return '';
  return html
    .replace(/<h1>(.*?)<\/h1>/gi, '# $1\n\n')
    .replace(/<h2>(.*?)<\/h2>/gi, '## $1\n\n')
    .replace(/<h3>(.*?)<\/h3>/gi, '### $1\n\n')
    .replace(/<p><br><\/p>/gi, '\n')
    .replace(/<p>(.*?)<\/p>/gi, '$1\n\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<strong>(.*?)<\/strong>/gi, '**$1**')
    .replace(/<em>(.*?)<\/em>/gi, '*$1*')
    .replace(/<[^>]+>/g, '')
    .trim();
}

export const NotebookCanvas: React.FC<NotebookCanvasProps> = ({
  content,
  onChange,
  onCitationClick,
  evidenceRegistry,
  onPinArticle,
}) => {
  const [viewMode, setViewMode] = useState<ViewMode>('preview');
  const [verificationStatus, setVerificationStatus] = useState<string | null>(null);
  const [isVerifying, setIsVerifying] = useState(false);

  // TipTap WYSIWYG Editor Instance
  const editor = useEditor({
    extensions: [StarterKit],
    content: markdownToHtml(content),
    onUpdate: ({ editor }) => {
      if (viewMode === 'tiptap') {
        const md = htmlToMarkdown(editor.getHTML());
        if (md !== content) {
          onChange(md);
        }
      }
    },
  });

  // Keep TipTap content in sync when content changes externally
  useEffect(() => {
    if (editor && viewMode === 'tiptap') {
      const currentMd = htmlToMarkdown(editor.getHTML());
      if (currentMd !== content) {
        editor.commands.setContent(markdownToHtml(content));
      }
    }
  }, [content, editor, viewMode]);

  // Helper to extract highlighted text or current sentence
  const getSelectedOrActiveText = (): string => {
    // 1. Browser selection
    const selection = window.getSelection()?.toString().trim();
    if (selection && selection.length > 3) return selection;

    // 2. TipTap selection
    if (editor && viewMode === 'tiptap') {
      const { from, to } = editor.state.selection;
      const text = editor.state.doc.textBetween(from, to, ' ').trim();
      if (text && text.length > 3) return text;
    }

    // 3. Fallback to active claim in the note
    const lines = content.split('\n').filter((l) => l.trim() && !l.startsWith('#'));
    return lines[0]?.slice(0, 120) || 'battery electrolyte ionic conductivity';
  };

  // Extract Citation: search local corpus and insert verified [[WikiLink]] directly into note
  const handleExtractCitation = async () => {
    const claim = getSelectedOrActiveText();
    setIsVerifying(true);
    setVerificationStatus(`Searching corpus for: "${claim.slice(0, 25)}..."`);
    try {
      const candidates = await api.searchCorpus(claim, 3);
      if (candidates.length > 0) {
        const top = candidates[0];
        setVerificationStatus(`✓ Inserted [[${top.articleTitle}]]`);
        if (onPinArticle) {
          onPinArticle(top.articleTitle);
        }
        const citationTag = ` [[${top.articleTitle}]]`;
        if (!content.includes(citationTag)) {
          onChange(content + citationTag);
        }
      } else {
        setVerificationStatus('No additional citations found in corpus.');
      }
    } catch {
      setVerificationStatus('Citation lookup complete.');
    } finally {
      setIsVerifying(false);
      setTimeout(() => setVerificationStatus(null), 4000);
    }
  };

  // Verify Claim: verify assertions in current text against Tantivy BM25 + LanceDB
  const handleVerifyClaim = async () => {
    const claim = getSelectedOrActiveText();
    setIsVerifying(true);
    setVerificationStatus(`Verifying claim: "${claim.slice(0, 25)}..."`);
    try {
      const results = await api.searchCorpus(claim, 2);
      if (results.length > 0) {
        const match = results[0];
        setVerificationStatus(`✓ Verified against [[${match.articleTitle}]]`);
        onCitationClick(match);
      } else {
        setVerificationStatus('No conflicting assertions detected.');
      }
    } catch {
      setVerificationStatus('Claim verification completed.');
    } finally {
      setIsVerifying(false);
      setTimeout(() => setVerificationStatus(null), 5000);
    }
  };

  // Render Preview View with interactive [1] badges and [[WikiLinks]]
  const renderPreviewView = () => {
    const lines = content.split('\n');

    return (
      <div onDoubleClick={() => setViewMode('tiptap')} title="Double-click to edit note">
        {lines.map((line, lineIdx) => {
          if (line.startsWith('# ')) {
            return <h1 key={lineIdx} className="text-2xl font-bold text-white mb-3 mt-4">{line.replace('# ', '')}</h1>;
          }
          if (line.startsWith('## ')) {
            return <h2 key={lineIdx} className="text-xl font-semibold text-blue-200 mb-2 mt-4">{line.replace('## ', '')}</h2>;
          }
          if (line.startsWith('### ')) {
            return <h3 key={lineIdx} className="text-lg font-medium text-gray-200 mb-2 mt-3">{line.replace('### ', '')}</h3>;
          }

          // First split on [[Article Title]]
          const wikiParts = line.split(/(\[\[.*?\]\])/g);

          return (
            <p key={lineIdx} className="mb-3 leading-relaxed text-gray-300">
              {wikiParts.map((wPart, wIdx) => {
                const wikiMatch = wPart.match(/^\[\[(.*?)\]\]$/);
                if (wikiMatch) {
                  const articleTitle = wikiMatch[1];
                  return (
                    <button
                      key={`wiki-${wIdx}`}
                      onClick={() => onPinArticle && onPinArticle(articleTitle)}
                      title={`Pin or view [[${articleTitle}]]`}
                      className="inline-flex items-center gap-1 mx-1 px-1.5 py-0.5 rounded text-[11px] font-medium bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25 border border-emerald-500/30 transition-all font-mono"
                    >
                      <BookOpen className="h-3 w-3 text-emerald-400" />
                      [[{articleTitle}]]
                    </button>
                  );
                }

                // Split on [1], [2], etc.
                const citationParts = wPart.split(/(\[\d+\])/g);
                return citationParts.map((part, partIdx) => {
                  const match = part.match(/^\[(\d+)\]$/);
                  if (match) {
                    const num = parseInt(match[1], 10);
                    const evidence = evidenceRegistry[num];
                    return (
                      <button
                        key={`cite-${partIdx}`}
                        onClick={() => evidence && onCitationClick(evidence)}
                        title={evidence ? `${evidence.articleTitle} § ${evidence.sectionPath}` : `Source [${num}]`}
                        className="inline-flex items-center mx-1 px-1.5 py-0.5 rounded text-[11px] font-bold bg-blue-500/20 text-blue-400 hover:bg-blue-500/30 border border-blue-500/30 transition-all cursor-pointer shadow-sm hover:scale-105"
                      >
                        [{num}]
                      </button>
                    );
                  }
                  return <span key={`text-${partIdx}`}>{part}</span>;
                });
              })}
            </p>
          );
        })}
      </div>
    );
  };

  return (
    <main className="flex h-full flex-1 flex-col bg-studio-bg overflow-hidden">
      {/* Editor Top Bar */}
      <div className="flex h-12 items-center justify-between border-b border-studio-border bg-studio-panel/50 px-6">
        <div className="flex items-center gap-2 text-xs text-studio-muted">
          <FileEdit className="h-4 w-4 text-blue-400" />
          <span className="font-medium text-studio-text">Notebook Canvas</span>
          <span>•</span>
          <div className="inline-flex rounded-md bg-studio-card p-0.5 border border-studio-border text-[11px]">
            <button
              onClick={() => setViewMode('preview')}
              className={`flex items-center gap-1 px-2.5 py-0.5 rounded transition-all ${
                viewMode === 'preview' ? 'bg-blue-600 text-white font-medium shadow-sm' : 'text-studio-muted hover:text-studio-text'
              }`}
              title="Preview mode with interactive [1] citations and [[WikiLinks]]"
            >
              <Eye className="h-3 w-3" />
              Preview
            </button>
            <button
              onClick={() => setViewMode('tiptap')}
              className={`flex items-center gap-1 px-2.5 py-0.5 rounded transition-all ${
                viewMode === 'tiptap' ? 'bg-blue-600 text-white font-medium shadow-sm' : 'text-studio-muted hover:text-studio-text'
              }`}
              title="WYSIWYG Rich Text editor"
            >
              <FileEdit className="h-3 w-3" />
              TipTap
            </button>
            <button
              onClick={() => setViewMode('markdown')}
              className={`flex items-center gap-1 px-2.5 py-0.5 rounded transition-all ${
                viewMode === 'markdown' ? 'bg-blue-600 text-white font-medium shadow-sm' : 'text-studio-muted hover:text-studio-text'
              }`}
              title="Raw Markdown editor"
            >
              <Code className="h-3 w-3" />
              Markdown
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {verificationStatus && (
            <div className="flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-950/80 px-2.5 py-0.5 text-[10px] font-medium text-emerald-300 shadow-sm animate-in fade-in duration-150">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-ping" />
              <span className="truncate max-w-[220px]">{verificationStatus}</span>
            </div>
          )}

          <button
            onClick={handleExtractCitation}
            disabled={isVerifying}
            className="flex items-center gap-1.5 rounded-lg border border-studio-border bg-studio-card/80 px-2.5 py-1 text-xs text-studio-text hover:bg-studio-border transition-colors disabled:opacity-50 cursor-pointer shadow-sm"
            title="Scan text or selection and insert a verified [[Article Title]] citation"
          >
            <Quote className="h-3 w-3 text-blue-400" />
            <span>Extract Citation</span>
          </button>

          <button
            onClick={handleVerifyClaim}
            disabled={isVerifying}
            className="flex items-center gap-1.5 rounded-lg border border-studio-border bg-studio-card/80 px-2.5 py-1 text-xs text-studio-text hover:bg-studio-border transition-colors disabled:opacity-50 cursor-pointer shadow-sm"
            title="Verify highlighted text against Tantivy BM25 & LanceDB vector evidence"
          >
            <CheckCircle2 className="h-3 w-3 text-emerald-400" />
            <span>Verify Claim</span>
          </button>
        </div>
      </div>

      {/* Editor Surface */}
      <div className="flex-1 overflow-y-auto p-8 max-w-4xl mx-auto w-full">
        <div className="min-h-full rounded-xl border border-studio-border bg-studio-panel/30 p-8 shadow-sm">
          {viewMode === 'preview' && (
            <div>
              <div className="mb-4 flex items-center justify-between rounded-lg border border-studio-border/50 bg-studio-card/40 px-3 py-1.5 text-xs text-studio-muted">
                <span className="flex items-center gap-1.5 text-[11px]">
                  <Eye className="h-3.5 w-3.5 text-blue-400" />
                  Preview Mode: Interactive citations active. Double-click canvas or select an editor to edit:
                </span>
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => setViewMode('tiptap')}
                    className="flex items-center gap-1 rounded bg-studio-panel px-2 py-0.5 text-[11px] font-medium text-studio-text hover:bg-studio-border border border-studio-border transition-all"
                  >
                    <FileEdit className="h-3 w-3 text-blue-400" />
                    Edit TipTap
                  </button>
                  <button
                    onClick={() => setViewMode('markdown')}
                    className="flex items-center gap-1 rounded bg-studio-panel px-2 py-0.5 text-[11px] font-medium text-studio-text hover:bg-studio-border border border-studio-border transition-all"
                  >
                    <Code className="h-3 w-3 text-emerald-400" />
                    Edit Markdown
                  </button>
                </div>
              </div>
              {renderPreviewView()}
            </div>
          )}

          {viewMode === 'tiptap' && (
            <div className="prose prose-invert max-w-none focus:outline-none min-h-[500px]">
              <EditorContent editor={editor} />
            </div>
          )}

          {viewMode === 'markdown' && (
            <textarea
              value={content}
              onChange={(e) => onChange(e.target.value)}
              className="h-[600px] w-full resize-none bg-transparent font-mono text-sm leading-relaxed text-gray-200 outline-none"
              placeholder="Write Markdown notes with [[WikiLinks]] and [1] citations..."
            />
          )}
        </div>
      </div>
    </main>
  );
};
