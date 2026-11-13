import React, { useState } from 'react';
import katex from 'katex';
import { BookOpen, Copy, Check } from 'lucide-react';
import { CitationEvidence } from '../../types';

interface MarkdownMathViewProps {
  content: string;
  evidenceRegistry?: Record<number, CitationEvidence>;
  onCitationClick?: (evidence: CitationEvidence) => void;
  onPinArticle?: (title: string) => void;
  className?: string;
  onDoubleClick?: () => void;
  title?: string;
}

interface MarkdownBlock {
  type: 'h1' | 'h2' | 'h3' | 'blockquote' | 'math-block' | 'code-block' | 'list-item' | 'paragraph' | 'blank';
  content: string;
  lang?: string;
}

function renderKatexHtml(tex: string, displayMode: boolean): string {
  try {
    return katex.renderToString(tex, {
      displayMode,
      throwOnError: false,
    });
  } catch (err) {
    console.warn('KaTeX rendering error:', err);
    return `<span class="text-amber-400/80 font-mono text-xs">${tex}</span>`;
  }
}

const CodeBlockCard: React.FC<{ code: string; lang?: string }> = ({ code, lang }) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="my-3 rounded-xl border border-studio-border bg-[#0a0b10] shadow-sm overflow-hidden text-xs font-mono">
      {/* Terminal Title Bar */}
      <div className="flex h-8 items-center justify-between border-b border-studio-border/60 bg-studio-card/60 px-3 select-none">
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1.5 opacity-60">
            <span className="h-2 w-2 rounded-full bg-red-400" />
            <span className="h-2 w-2 rounded-full bg-amber-400" />
            <span className="h-2 w-2 rounded-full bg-emerald-400" />
          </div>
          {lang && (
            <span className="text-[10px] uppercase font-bold tracking-wider text-amber-400/90 ml-1">
              {lang}
            </span>
          )}
        </div>

        <button
          onClick={handleCopy}
          className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-studio-muted hover:text-white hover:bg-studio-border transition-colors cursor-pointer"
          title="Copy code to clipboard"
        >
          {copied ? (
            <>
              <Check className="h-3 w-3 text-emerald-400" />
              <span className="text-emerald-400 font-sans font-medium">Copied!</span>
            </>
          ) : (
            <>
              <Copy className="h-3 w-3" />
              <span className="font-sans">Copy</span>
            </>
          )}
        </button>
      </div>

      {/* Code Content */}
      <pre className="p-3.5 overflow-x-auto text-xs leading-relaxed text-gray-200 selection:bg-amber-500/30">
        <code>{code}</code>
      </pre>
    </div>
  );
};

function parseMarkdownBlocks(md: string): MarkdownBlock[] {
  const blocks: MarkdownBlock[] = [];
  const lines = md.split('\n');
  let inMathBlock = false;
  let mathBuffer: string[] = [];
  let inCodeBlock = false;
  let codeBuffer: string[] = [];
  let currentCodeLang = '';

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    // Multiline or single-line math block ($$)
    if (!inCodeBlock && trimmed.startsWith('$$')) {
      if (!inMathBlock) {
        if (trimmed.endsWith('$$') && trimmed.length > 2) {
          blocks.push({ type: 'math-block', content: trimmed.slice(2, -2).trim() });
        } else {
          inMathBlock = true;
          mathBuffer = [trimmed.slice(2)];
        }
        continue;
      } else {
        inMathBlock = false;
        mathBuffer.push(trimmed.slice(0, -2));
        blocks.push({ type: 'math-block', content: mathBuffer.join('\n').trim() });
        mathBuffer = [];
        continue;
      }
    }

    if (inMathBlock) {
      if (trimmed.endsWith('$$')) {
        inMathBlock = false;
        mathBuffer.push(trimmed.slice(0, -2));
        blocks.push({ type: 'math-block', content: mathBuffer.join('\n').trim() });
        mathBuffer = [];
      } else {
        mathBuffer.push(line);
      }
      continue;
    }

    // Code block (```)
    if (!inMathBlock && trimmed.startsWith('```')) {
      if (!inCodeBlock) {
        inCodeBlock = true;
        currentCodeLang = trimmed.slice(3).trim();
        codeBuffer = [];
      } else {
        inCodeBlock = false;
        blocks.push({ 
          type: 'code-block', 
          content: codeBuffer.join('\n'),
          lang: currentCodeLang
        });
        codeBuffer = [];
        currentCodeLang = '';
      }
      continue;
    }

    if (inCodeBlock) {
      codeBuffer.push(line);
      continue;
    }

    // Headings, blockquotes, lists
    if (trimmed.startsWith('# ')) {
      blocks.push({ type: 'h1', content: line.replace(/^#\s+/, '') });
    } else if (trimmed.startsWith('## ')) {
      blocks.push({ type: 'h2', content: line.replace(/^##\s+/, '') });
    } else if (trimmed.startsWith('### ')) {
      blocks.push({ type: 'h3', content: line.replace(/^###\s+/, '') });
    } else if (trimmed.startsWith('> ')) {
      blocks.push({ type: 'blockquote', content: line.replace(/^>\s+/, '') });
    } else if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
      blocks.push({ type: 'list-item', content: line.replace(/^[-*]\s+/, '') });
    } else if (trimmed.length === 0) {
      blocks.push({ type: 'blank', content: '' });
    } else {
      blocks.push({ type: 'paragraph', content: line });
    }
  }

  if (inMathBlock && mathBuffer.length > 0) {
    blocks.push({ type: 'math-block', content: mathBuffer.join('\n').trim() });
  }
  if (inCodeBlock && codeBuffer.length > 0) {
    blocks.push({ 
      type: 'code-block', 
      content: codeBuffer.join('\n'),
      lang: currentCodeLang
    });
  }

  return blocks;
}

export const MarkdownMathView: React.FC<MarkdownMathViewProps> = ({
  content,
  evidenceRegistry = {},
  onCitationClick,
  onPinArticle,
  className = '',
  onDoubleClick,
  title,
}) => {
  const blocks = parseMarkdownBlocks(content);

  // Regex to detect:
  // 1. Inline display math: $$...$$
  // 2. Inline math: $...$ (requires non-space bounds)
  // 3. Inline code: `...`
  // 4. WikiLink: [[...]]
  // 5. Citation marker: [1], [2], etc.
  const inlineTokenRegex = /(\$\$[\s\S]*?\$\$|(?<![\w\\\$])\$(?!\s)[^\$\n]+?(?<!\s)\$(?![\w\\\$])|`[^`\n]+`|\[\[.*?\]\]|\[\d+\])/g;

  const renderInlineElements = (text: string, blockKey: string | number) => {
    const parts = text.split(inlineTokenRegex);

    return parts.map((part, pIdx) => {
      const key = `${blockKey}-${pIdx}`;

      // 1. Block/Display Math inside line: $$...$$
      if (part.startsWith('$$') && part.endsWith('$$') && part.length > 3) {
        const tex = part.slice(2, -2).trim();
        return (
          <span
            key={key}
            className="my-1.5 inline-block text-amber-200"
            dangerouslySetInnerHTML={{ __html: renderKatexHtml(tex, true) }}
          />
        );
      }

      // 2. Inline Math: $...$
      if (part.startsWith('$') && part.endsWith('$') && part.length > 2) {
        const tex = part.slice(1, -1).trim();
        return (
          <span
            key={key}
            className="inline-math px-0.5 text-amber-100/90 font-serif"
            dangerouslySetInnerHTML={{ __html: renderKatexHtml(tex, false) }}
          />
        );
      }

      // 3. Inline Code: `...`
      if (part.startsWith('`') && part.endsWith('`') && part.length > 1) {
        return (
          <code
            key={key}
            className="rounded px-1.5 py-0.5 text-[11px] font-mono font-medium bg-amber-500/10 text-amber-300 border border-amber-500/25 mx-0.5 select-text"
          >
            {part.slice(1, -1)}
          </code>
        );
      }

      // 4. WikiLink: [[Article Title]]
      const wikiMatch = part.match(/^\[\[(.*?)\]\]$/);
      if (wikiMatch) {
        const articleTitle = wikiMatch[1];
        return (
          <button
            key={key}
            onClick={() => onPinArticle && onPinArticle(articleTitle)}
            title={`Pin or view [[${articleTitle}]]`}
            className="inline-flex items-center gap-1 mx-1 px-1.5 py-0.5 rounded text-[11px] font-medium bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25 border border-emerald-500/30 transition-all font-mono cursor-pointer"
          >
            <BookOpen className="h-3 w-3 text-emerald-400" />
            [[{articleTitle}]]
          </button>
        );
      }

      // 5. Citation Badge: [1], [2]
      const citeMatch = part.match(/^\[(\d+)\]$/);
      if (citeMatch) {
        const num = parseInt(citeMatch[1], 10);
        const evidence = evidenceRegistry[num];
        return (
          <button
            key={key}
            onClick={() => evidence && onCitationClick && onCitationClick(evidence)}
            title={evidence ? `${evidence.articleTitle} § ${evidence.sectionPath}` : `Source [${num}]`}
            className="inline-flex items-center mx-1 px-1.5 py-0.2 rounded-full text-[11px] font-bold bg-amber-500/20 text-amber-300 hover:bg-amber-500/35 border border-amber-500/40 transition-all cursor-pointer shadow-xs hover:scale-105"
          >
            [{num}]
          </button>
        );
      }

      // 6. Normal text
      return <span key={key}>{part}</span>;
    });
  };

  return (
    <div
      onDoubleClick={onDoubleClick}
      title={title}
      className={`select-text leading-relaxed ${className}`}
    >
      {blocks.map((block, bIdx) => {
        switch (block.type) {
          case 'h1':
            return (
              <h1 key={bIdx} className="text-2xl font-bold text-white mb-2 mt-4 tracking-tight">
                {renderInlineElements(block.content, bIdx)}
              </h1>
            );
          case 'h2':
            return (
              <h2 key={bIdx} className="text-xl font-semibold text-slate-100 mb-2 mt-4 tracking-tight">
                {renderInlineElements(block.content, bIdx)}
              </h2>
            );
          case 'h3':
            return (
              <h3 key={bIdx} className="text-lg font-medium text-slate-200 mb-1.5 mt-3">
                {renderInlineElements(block.content, bIdx)}
              </h3>
            );
          case 'math-block':
            return (
              <div
                key={bIdx}
                className="math-block-container my-3 text-center"
                dangerouslySetInnerHTML={{ __html: renderKatexHtml(block.content, true) }}
              />
            );
          case 'code-block':
            return (
              <CodeBlockCard
                key={bIdx}
                code={block.content}
                lang={block.lang}
              />
            );
          case 'blockquote':
            return (
              <blockquote
                key={bIdx}
                className="border-l-3 border-amber-500 bg-amber-500/5 px-4 py-2 rounded-r text-gray-300 italic my-2"
              >
                {renderInlineElements(block.content, bIdx)}
              </blockquote>
            );
          case 'list-item':
            return (
              <li key={bIdx} className="ml-5 list-disc text-gray-300 leading-relaxed my-0.5">
                {renderInlineElements(block.content, bIdx)}
              </li>
            );
          case 'blank':
            return <div key={bIdx} className="h-2" />;
          case 'paragraph':
          default:
            return (
              <p key={bIdx} className="mb-2.5 leading-relaxed text-gray-300">
                {renderInlineElements(block.content, bIdx)}
              </p>
            );
        }
      })}
    </div>
  );
};
