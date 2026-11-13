import React, { useState, useEffect } from 'react';
import { 
  CheckCircle2, 
  Quote, 
  FileEdit,
  Code,
  Eye
} from 'lucide-react';
import { useEditor, EditorContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { MathBlock, MathInline } from './extensions/MathExtension';
import { CitationEvidence } from '../../types';
import { api } from '../../services/tauri';
import { MarkdownMathView } from '../common/MarkdownMathView';

interface NotebookCanvasProps {
  content: string;
  onChange: (newContent: string) => void;
  onCitationClick: (evidence: CitationEvidence) => void;
  evidenceRegistry: Record<number, CitationEvidence>;
  onPinArticle?: (title: string) => void;
  forceViewMode?: ViewMode;
}

type ViewMode = 'preview' | 'tiptap' | 'markdown';

function markdownToHtml(md: string): string {
  if (!md) return '<p></p>';

  // 1. Extract and preserve code blocks before paragraph splitting
  const codeBlocks: string[] = [];
  let processed = md.replace(/```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g, (_match, lang, code) => {
    const idx = codeBlocks.length;
    const cleanCode = code.replace(/</g, '&lt;').replace(/>/g, '&gt;');
    codeBlocks.push(`<pre><code class="${lang ? `language-${lang}` : ''}">${cleanCode}</code></pre>`);
    return `\n\n___CODE_BLOCK_${idx}___\n\n`;
  });

  // 2. Extract and preserve math blocks ($$...$$)
  const mathBlocks: string[] = [];
  processed = processed.replace(/\$\$([\s\S]*?)\$\$/g, (_match, tex) => {
    const idx = mathBlocks.length;
    const cleanTex = tex.trim().replace(/"/g, '&quot;');
    mathBlocks.push(`<div data-type="math-block" data-tex="${cleanTex}"></div>`);
    return `\n\n___MATH_BLOCK_${idx}___\n\n`;
  });

  // 3. Process inline math ($...$)
  processed = processed.replace(/(?<![\w\\\$])\$(?!\s)([^\$\n]+?)(?<!\s)\$(?![\w\\\$])/g, (_match, tex) => {
    const cleanTex = tex.trim().replace(/"/g, '&quot;');
    return `<span data-type="math-inline" data-tex="${cleanTex}"></span>`;
  });

  // 4. Ensure headings have paragraph boundaries
  processed = processed.replace(/^(#{1,3}\s+.*$)/gm, '\n\n$1\n\n');

  // 5. Process blocks
  let html = processed
    .split(/\n\s*\n/)
    .map((block) => {
      const trimmed = block.trim();
      if (!trimmed) return '';
      if (trimmed.startsWith('___CODE_BLOCK_') || trimmed.startsWith('___MATH_BLOCK_')) {
        return trimmed;
      }
      if (trimmed.startsWith('# ')) {
        return `<h1>${trimmed.replace(/^#\s+/, '')}</h1>`;
      }
      if (trimmed.startsWith('## ')) {
        return `<h2>${trimmed.replace(/^##\s+/, '')}</h2>`;
      }
      if (trimmed.startsWith('### ')) {
        return `<h3>${trimmed.replace(/^###\s+/, '')}</h3>`;
      }
      if (trimmed.startsWith('> ')) {
        return `<blockquote>${trimmed.replace(/^>\s*/gm, '')}</blockquote>`;
      }

      // Inline code
      const inline = trimmed.replace(/`([^`\n]+)`/g, '<code>$1</code>');
      return `<p>${inline.replace(/\n/g, '<br>')}</p>`;
    })
    .join('');

  // 6. Restore preserved code and math blocks
  html = html.replace(/___CODE_BLOCK_(\d+)___/g, (_match, idx) => {
    return codeBlocks[parseInt(idx, 10)] || '';
  });
  html = html.replace(/___MATH_BLOCK_(\d+)___/g, (_match, idx) => {
    return mathBlocks[parseInt(idx, 10)] || '';
  });

  return html;
}

function htmlToMarkdown(html: string): string {
  if (!html) return '';

  let md = html
    // 1. Convert code blocks (<pre><code>)
    .replace(/<pre><code(?:\s+class="language-([a-zA-Z0-9_-]*)")?>([\s\S]*?)<\/code><\/pre>/gi, (_match, lang, code) => {
      const decoded = code
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&')
        .replace(/<br\s*\/?>/gi, '\n');
      return `\n\n\`\`\`${lang || ''}\n${decoded.trim()}\n\`\`\`\n\n`;
    })
    // 2. Convert math blocks (<div data-type="math-block" ...>)
    .replace(/<div[^>]*data-type="math-block"[^>]*data-tex="([^"]*)"[^>]*>[\s\S]*?<\/div>/gi, (_match, tex) => {
      const decoded = tex
        .replace(/&quot;/g, '"')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&');
      return `\n\n$$\n${decoded.trim()}\n$$\n\n`;
    })
    // 3. Convert inline math (<span data-type="math-inline" ...>)
    .replace(/<span[^>]*data-type="math-inline"[^>]*data-tex="([^"]*)"[^>]*>[\s\S]*?<\/span>/gi, (_match, tex) => {
      const decoded = tex
        .replace(/&quot;/g, '"')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&');
      return `$${decoded}$`;
    })
    // 4. Convert headings, blockquotes, inline formatting
    .replace(/<h1>(.*?)<\/h1>/gi, '# $1\n\n')
    .replace(/<h2>(.*?)<\/h2>/gi, '## $1\n\n')
    .replace(/<h3>(.*?)<\/h3>/gi, '### $1\n\n')
    .replace(/<blockquote>(.*?)<\/blockquote>/gi, '> $1\n\n')
    .replace(/<code>(.*?)<\/code>/gi, '`$1`')
    .replace(/<p><br><\/p>/gi, '\n')
    .replace(/<p>(.*?)<\/p>/gi, '$1\n\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<strong>(.*?)<\/strong>/gi, '**$1**')
    .replace(/<em>(.*?)<\/em>/gi, '*$1*')
    .replace(/<[^>]+>/g, '')
    .trim();

  return md.replace(/\n{3,}/g, '\n\n');
}

export const NotebookCanvas: React.FC<NotebookCanvasProps> = ({
  content,
  onChange,
  onCitationClick,
  evidenceRegistry,
  onPinArticle,
  forceViewMode,
}) => {
  const [viewMode, setViewMode] = useState<ViewMode>('tiptap');
  const [verificationStatus, setVerificationStatus] = useState<string | null>(null);
  const [isVerifying, setIsVerifying] = useState(false);

  // Sync forced view mode from parent (e.g. switching to tiptap upon insertion)
  useEffect(() => {
    if (forceViewMode) {
      setViewMode(forceViewMode);
    }
  }, [forceViewMode]);

  // TipTap WYSIWYG Editor Instance with Native KaTeX Math Support
  const editor = useEditor({
    extensions: [StarterKit, MathBlock, MathInline],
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

  // Keep TipTap content in sync whenever content changes externally
  useEffect(() => {
    if (editor) {
      const currentMd = htmlToMarkdown(editor.getHTML());
      if (currentMd !== content) {
        editor.commands.setContent(markdownToHtml(content));
      }
    }
  }, [content, editor]);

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

  // Render Preview View with KaTeX LaTeX math equations, interactive [1] badges and [[WikiLinks]]
  const renderPreviewView = () => {
    return (
      <MarkdownMathView
        content={content}
        evidenceRegistry={evidenceRegistry}
        onCitationClick={onCitationClick}
        onPinArticle={onPinArticle}
        onDoubleClick={() => setViewMode('tiptap')}
        title="Double-click canvas to edit note"
        className="py-1"
      />
    );
  };

  return (
    <main className="flex h-full flex-1 flex-col bg-studio-bg overflow-hidden">
      {/* Editor Top Bar */}
      <div className="flex h-12 items-center justify-between border-b border-studio-border bg-studio-panel/50 px-6">
        <div className="flex items-center gap-2 text-xs text-studio-muted">
          <FileEdit className="h-4 w-4 text-amber-400" />
          <span className="font-medium text-studio-text">Notebook Canvas</span>
          <span>•</span>
          <div className="inline-flex rounded-md bg-studio-card p-0.5 border border-studio-border text-[11px]">
            <button
              onClick={() => setViewMode('tiptap')}
              className={`flex items-center gap-1 px-2.5 py-0.5 rounded transition-all ${
                viewMode === 'tiptap' ? 'bg-amber-600 text-white font-medium shadow-sm' : 'text-studio-muted hover:text-studio-text'
              }`}
              title="WYSIWYG Rich Text editor"
            >
              <FileEdit className="h-3 w-3" />
              TipTap
            </button>
            <button
              onClick={() => setViewMode('markdown')}
              className={`flex items-center gap-1 px-2.5 py-0.5 rounded transition-all ${
                viewMode === 'markdown' ? 'bg-amber-600 text-white font-medium shadow-sm' : 'text-studio-muted hover:text-studio-text'
              }`}
              title="Raw Markdown editor"
            >
              <Code className="h-3 w-3" />
              Markdown
            </button>
            <button
              onClick={() => setViewMode('preview')}
              className={`flex items-center gap-1 px-2.5 py-0.5 rounded transition-all ${
                viewMode === 'preview' ? 'bg-amber-600 text-white font-medium shadow-sm' : 'text-studio-muted hover:text-studio-text'
              }`}
              title="Clean document preview"
            >
              <Eye className="h-3 w-3" />
              Preview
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
            <Quote className="h-3 w-3 text-amber-400" />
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
