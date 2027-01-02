import React, { useMemo, useState } from 'react';
import katex from 'katex';
import { Check, Copy } from 'lucide-react';
import { Marked, type Token, type Tokens, type TokenizerAndRendererExtension } from 'marked';
import { CitationEvidence } from '../../types';
import { CitationChip } from './CitationHoverCard';
import { dropMarks } from '../../lib/answerCheck';

interface MarkdownMathViewProps {
  content: string;
  evidenceRegistry?: Record<number, CitationEvidence>;
  onCitationClick?: (evidence: CitationEvidence) => void;
  onPinArticle?: (title: string) => void;
  onWikiLinkClick?: (title: string) => void;
  /** Wraps checked sentence number `i` of an answer that went through `markAnswer`. */
  renderChecked?: (i: number, children: React.ReactNode) => React.ReactNode;
  /** Smaller type for chat bubbles. */
  compact?: boolean;
  className?: string;
}

export function cleanTexForKatex(tex: string): string {
  if (!tex) return '';
  return tex
    .replace(/&amp;/g, '&')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&ge;/g, '\\ge')
    .replace(/&le;/g, '\\le')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

function katexHtml(tex: string, displayMode: boolean): string {
  try {
    return katex.renderToString(cleanTexForKatex(tex), { displayMode, throwOnError: false });
  } catch {
    // This string goes into innerHTML, so the raw TeX (model output or note text) must be escaped.
    return cleanTexForKatex(tex).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  }
}

// Same syntax rules as the editor bridge (src/lib/markdown.ts), plus [[WikiLinks]].
const ext: TokenizerAndRendererExtension[] = [
  {
    name: 'mathBlock',
    level: 'block',
    start: (src) => src.match(/\$\$/)?.index,
    tokenizer(src) {
      const m = /^\$\$([\s\S]+?)\$\$[ \t]*(?:\n|$)/.exec(src);
      return m ? { type: 'mathBlock', raw: m[0], tex: m[1].trim() } : undefined;
    },
    renderer: () => '',
  },
  {
    name: 'mathInline',
    level: 'inline',
    start: (src) => src.match(/\$/)?.index,
    tokenizer(src) {
      const m = /^\$\$([^$]+?)\$\$/.exec(src) || /^\$(?!\s)((?:\\.|[^\\$\n])+?)(?<!\s)\$(?!\d)/.exec(src);
      return m ? { type: 'mathInline', raw: m[0], tex: m[1], display: m[0].startsWith('$$') } : undefined;
    },
    renderer: () => '',
  },
  {
    name: 'wikiLink',
    level: 'inline',
    start: (src) => src.match(/\[\[/)?.index,
    tokenizer(src) {
      const m = /^\[\[([^\]\n]+)\]\]/.exec(src);
      return m ? { type: 'wikiLink', raw: m[0], title: m[1] } : undefined;
    },
    renderer: () => '',
  },
  {
    name: 'checked',
    level: 'inline',
    start: (src) => src.match(/\uE000/)?.index,
    tokenizer(src) {
      const m = /^\uE000(\d+);([^\uE001]*)\uE001/.exec(src);
      return m ? { type: 'checked', raw: m[0], index: Number(m[1]), tokens: this.lexer.inlineTokens(m[2]) } : undefined;
    },
    renderer: () => '',
  },
  {
    name: 'edited',
    level: 'inline',
    start: (src) => src.match(/\uE002/)?.index,
    tokenizer(src) {
      const m = /^\uE002([di])([^\uE003]*)\uE003/.exec(src);
      return m ? { type: 'edited', raw: m[0], old: m[1] === 'd', tokens: this.lexer.inlineTokens(m[2]) } : undefined;
    },
    renderer: () => '',
  },
  {
    name: 'citation',
    level: 'inline',
    start: (src) => src.match(/\[\d/)?.index,
    tokenizer(src) {
      const m = /^\[(\d{1,4})\](?![(:])/.exec(src);
      return m ? { type: 'citation', raw: m[0], index: parseInt(m[1], 10) } : undefined;
    },
    renderer: () => '',
  },
];

const parser = new Marked({ gfm: true, breaks: true });
parser.use({ extensions: ext });

const CodeBlock: React.FC<{ code: string; lang?: string }> = ({ code, lang }) => {
  const [copied, setCopied] = useState(false);
  return (
    <div className="group relative">
      <pre>
        <code>{code}</code>
      </pre>
      <div className="absolute right-2 top-2 flex items-center gap-1.5 opacity-0 transition-opacity group-hover:opacity-100">
        {lang && <span className="text-2xs uppercase tracking-wide text-studio-muted">{lang}</span>}
        <button
          onClick={() => {
            navigator.clipboard.writeText(code);
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1500);
          }}
          className="flex h-6 w-6 items-center justify-center rounded-md border border-studio-border bg-studio-panel text-studio-muted hover:text-studio-strong"
          aria-label="Copy code"
        >
          {copied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
        </button>
      </div>
    </div>
  );
};

export const MarkdownMathView: React.FC<MarkdownMathViewProps> = ({
  content, evidenceRegistry = {}, onCitationClick, onPinArticle, onWikiLinkClick, renderChecked, compact, className = '',
}) => {
  const tokens = useMemo(() => parser.lexer(content || ''), [content]);

  const inline = (toks: Token[] | undefined, key: string): React.ReactNode[] =>
    (toks ?? []).map((t, i) => {
      const k = `${key}.${i}`;
      const any = t as any;
      switch (t.type) {
        case 'text':
          return any.tokens ? <React.Fragment key={k}>{inline(any.tokens, k)}</React.Fragment> : <React.Fragment key={k}>{decodeEntities(any.text)}</React.Fragment>;
        case 'escape':
          return <React.Fragment key={k}>{any.text}</React.Fragment>;
        case 'strong':
          return <strong key={k}>{inline(any.tokens, k)}</strong>;
        case 'em':
          return <em key={k}>{inline(any.tokens, k)}</em>;
        case 'del':
          return <del key={k} className="text-studio-muted">{inline(any.tokens, k)}</del>;
        case 'codespan':
          return <code key={k}>{decodeEntities(any.text)}</code>;
        case 'br':
          return <br key={k} />;
        case 'link':
          return (
            <a key={k} href={any.href} title={any.title || any.href} onClick={(e) => e.preventDefault()}>
              {inline(any.tokens, k)}
            </a>
          );
        case 'mathInline':
          return <span key={k} dangerouslySetInnerHTML={{ __html: katexHtml(any.tex, !!any.display) }} />;
        case 'citation':
          return (
            <CitationChip
              key={k}
              index={any.index}
              evidence={evidenceRegistry[any.index]}
              onOpen={onCitationClick}
              onPinArticle={onPinArticle}
            />
          );
        case 'checked': {
          const inner = inline(any.tokens, k);
          return <React.Fragment key={k}>{renderChecked ? renderChecked(any.index, inner) : inner}</React.Fragment>;
        }
        case 'edited':
          return any.old
            ? <del key={k} className="check-old" aria-hidden>{inline(any.tokens, k)}</del>
            : <span key={k} className="check-new">{inline(any.tokens, k)}</span>;
        case 'wikiLink':
          return (
            <button
              key={k}
              type="button"
              className="wikilink"
              onClick={() => (onWikiLinkClick ? onWikiLinkClick(any.title) : onPinArticle?.(any.title))}
            >
              {any.title}
            </button>
          );
        case 'html':
          return /^<br\s*\/?>$/i.test(any.text) ? <br key={k} /> : <React.Fragment key={k}>{any.text}</React.Fragment>;
        default:
          return <React.Fragment key={k}>{any.raw}</React.Fragment>;
      }
    });

  const block = (toks: Token[], key: string): React.ReactNode[] =>
    toks.map((t, i) => {
      const k = `${key}/${i}`;
      const any = t as any;
      switch (t.type) {
        case 'space':
          return null;
        case 'heading': {
          const H = `h${Math.min(any.depth, 4)}` as 'h1';
          return <H key={k}>{inline(any.tokens, k)}</H>;
        }
        case 'paragraph':
          return <p key={k}>{inline(any.tokens, k)}</p>;
        case 'blockquote':
          return <blockquote key={k}>{block(any.tokens, k)}</blockquote>;
        case 'list': {
          const L = (any.ordered ? 'ol' : 'ul') as 'ol';
          return (
            <L key={k} start={any.ordered && any.start !== 1 ? any.start : undefined}>
              {(any as Tokens.List).items.map((item, j) => (
                <li key={`${k}-${j}`} className={item.task ? 'list-none' : undefined}>{item.task && <input type="checkbox" checked={!!item.checked} readOnly className="mr-1.5 accent-studio-accent" />}{item.loose ? block(item.tokens, `${k}-${j}`) : listItemInline(item.tokens, `${k}-${j}`)}</li>
              ))}
            </L>
          );
        }
        case 'code':
          return <CodeBlock key={k} code={any.text} lang={any.lang} />;
        case 'mathBlock':
          return <div key={k} className="math-block-container" dangerouslySetInnerHTML={{ __html: katexHtml(any.tex, true) }} />;
        case 'hr':
          return <hr key={k} />;
        case 'table': {
          const tb = any as Tokens.Table;
          return (
            <div key={k} className="overflow-x-auto">
              <table>
                <thead>
                  <tr>{tb.header.map((c, j) => <th key={j}>{inline(c.tokens, `${k}h${j}`)}</th>)}</tr>
                </thead>
                <tbody>
                  {tb.rows.map((row, r) => (
                    <tr key={r}>{row.map((c, j) => <td key={j}>{inline(c.tokens, `${k}r${r}c${j}`)}</td>)}</tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }
        case 'html':
          return <p key={k}>{any.text}</p>;
        default:
          return any.tokens ? <p key={k}>{inline(any.tokens, k)}</p> : <p key={k}>{any.raw}</p>;
      }
    });

  // Tight list items contain bare `text` tokens plus possibly nested lists.
  const listItemInline = (toks: Token[], key: string): React.ReactNode[] =>
    toks.map((t, i) => {
      const k = `${key}:${i}`;
      if (t.type === 'text') return <React.Fragment key={k}>{inline((t as any).tokens ?? [t], k)}</React.Fragment>;
      return <React.Fragment key={k}>{block([t], k)}</React.Fragment>;
    });

  return <div className={`doc ${compact ? 'doc-compact' : ''} ${className}`}>{block(tokens, 'b')}</div>;
};

function decodeEntities(text: string): string {
  const s = text && dropMarks(text);
  if (!s || !s.includes('&')) return s;
  return s
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}
