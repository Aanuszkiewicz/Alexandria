import React, { useEffect, useRef, useState } from 'react';
import { Check, Copy, FileInput, Pin } from 'lucide-react';
import { ArticleAttribution, CitationEvidence, FullArticleRecord } from '../../types';
import { api } from '../../services/tauri';
import { MarkdownMathView } from '../common/MarkdownMathView';
import { Tip } from '../common/Tooltip';

interface SourceNoteCanvasProps {
  title: string;
  evidence?: CitationEvidence;
  article?: FullArticleRecord;
  mode: 'passage' | 'full';
  onModeChange: (mode: 'passage' | 'full') => void;
  onInsertQuote: (markdown: string) => void;
  onPin: () => void;
  isPinned: boolean;
  /** One of the user's own documents, not a Wikipedia article. */
  own?: boolean;
}

export function formatSectionPath(path?: string): string {
  if (!path || !path.trim() || /^(overview|article overview|lead section)$/i.test(path.trim())) return 'Introduction';
  return path.replace(/\s*>\s*/g, ' › ');
}

const quote = (text: string, title: string, section: string) =>
  `> ${text.trim().replace(/\n+/g, '\n> ')}\n>\n> — [[${title}]], ${formatSectionPath(section)}`;

export const SourceNoteCanvas: React.FC<SourceNoteCanvasProps> = ({
  title, evidence, article, mode, onModeChange, onInsertQuote, onPin, isPinned, own,
}) => {
  const sections = article?.sections ?? [];
  const highlightRef = useRef<HTMLElement | null>(null);

  // In full-article mode, scroll to the cited section.
  useEffect(() => {
    if (mode === 'full' && evidence) {
      window.setTimeout(() => highlightRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 50);
    }
  }, [mode, evidence]);

  const notFound = article && !article.found && !evidence;

  return (
    <div className="flex-1 overflow-y-auto select-text">
      <div className="mx-auto w-full max-w-3xl px-10 py-10">
        <header className="mb-6">
          <h1 className="text-[26px] font-bold leading-tight tracking-tight text-studio-strong">{title}</h1>
          {evidence && mode === 'passage' && (
            <p className="mt-1 text-xs text-studio-muted">{formatSectionPath(evidence.sectionPath)}</p>
          )}
          {!notFound && own && <p className="mt-1 text-2xs text-studio-muted">Your source</p>}
          {!notFound && !own && <Attribution title={title} attribution={article?.attribution} />}
          {!isPinned && !notFound && !own && (
            <button
              onClick={onPin}
              className="mt-3 inline-flex items-center gap-1.5 rounded-md border border-studio-border px-2 py-1 text-xs text-studio-muted hover:border-studio-accent/40 hover:text-studio-strong"
            >
              <Pin className="h-3 w-3" /> Pin to this notebook
            </button>
          )}
        </header>

        {notFound && (
          <div className="rounded-xl border border-dashed border-studio-border p-6 text-sm text-studio-muted">
            {own ? 'This source was removed from the notebook.' : "This article isn't in the library you're using."}
          </div>
        )}

        {mode === 'passage' && evidence && (
          <>
            <Passage text={evidence.text} onInsert={() => onInsertQuote(quote(evidence.text, title, evidence.sectionPath))} highlighted />
            {sections.length > 1 && (
              <button onClick={() => onModeChange('full')} className="mt-4 text-xs font-medium text-studio-accent-fg hover:underline">
                Read the full {own ? 'document' : 'article'} · {sections.length} sections
              </button>
            )}
          </>
        )}

        {(mode === 'full' || (!evidence && !notFound)) && (
          <>
            {sections.length > 3 && (
              <nav className="mb-8 rounded-xl border border-studio-border-subtle bg-studio-card/40 p-3">
                <div className="mb-1.5 text-2xs font-semibold uppercase tracking-wide text-studio-muted">Contents</div>
                <ol className="columns-2 gap-6 text-xs">
                  {sections.map((s, i) => (
                    <li key={i} className="break-inside-avoid">
                      <button
                        onClick={() => document.getElementById(`src-sec-${i}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                        className="block w-full truncate py-0.5 text-left text-studio-text hover:text-studio-accent-fg"
                      >
                        {formatSectionPath(s.sectionPath)}
                      </button>
                    </li>
                  ))}
                </ol>
              </nav>
            )}
            {sections.map((s, i) => {
              // Sections are rebuilt from overlapping windows, so the cited passage sits inside one.
              const isCited = !!evidence && s.text.includes(evidence.text);
              return (
                <section
                  key={i}
                  id={`src-sec-${i}`}
                  ref={isCited ? (el) => { highlightRef.current = el; } : undefined}
                  className="mb-7 scroll-mt-6"
                >
                  <h2 className="mb-2 text-[15px] font-semibold text-studio-strong">{formatSectionPath(s.sectionPath)}</h2>
                  <Passage text={s.text} onInsert={() => onInsertQuote(quote(s.text, title, s.sectionPath))} highlighted={isCited} />
                </section>
              );
            })}
          </>
        )}
      </div>
    </div>
  );
};

const Passage: React.FC<{ text: string; onInsert: () => void; highlighted?: boolean }> = ({ text, onInsert, highlighted }) => {
  const [copied, setCopied] = useState(false);
  return (
    <div
      className={`group relative rounded-lg ${
        highlighted ? 'border-l-[3px] border-studio-accent bg-studio-accent/[0.06] py-3 pl-4 pr-12' : 'pr-12'
      }`}
    >
      <MarkdownMathView content={text} />
      <div className="absolute right-1 top-1 flex flex-col gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
        <Tip label="Quote into note" side="left">
          <button onClick={onInsert} className="flex h-7 w-7 items-center justify-center rounded-md text-studio-muted hover:bg-studio-card hover:text-studio-strong">
            <FileInput className="h-3.5 w-3.5" />
          </button>
        </Tip>
        <Tip label={copied ? 'Copied' : 'Copy'} side="left">
          <button
            onClick={() => {
              navigator.clipboard.writeText(text);
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1500);
            }}
            className="flex h-7 w-7 items-center justify-center rounded-md text-studio-muted hover:bg-studio-card hover:text-studio-strong"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
          </button>
        </Tip>
      </div>
    </div>
  );
};

const LICENSE_URL = 'https://creativecommons.org/licenses/by-sa/4.0/';

/** CC BY-SA credit for an adapted Wikipedia article: the source revision, its authors (history),
 *  the licence, and a note that the text was changed. */
const Attribution: React.FC<{ title: string; attribution?: ArticleAttribution }> = ({ title, attribution }) => {
  const link = (label: string, url: string) => (
    <button onClick={() => api.openExternal(url)} className="underline decoration-dotted underline-offset-2 hover:text-studio-strong">
      {label}
    </button>
  );
  return (
    <p className="mt-1 text-2xs leading-relaxed text-studio-muted">
      Adapted from the Wikipedia article{' '}
      {attribution ? link(`“${title}”`, attribution.sourceUrl) : `“${title}”`}
      {attribution && <> (revision {attribution.revisionId}) by {link('its contributors', attribution.historyUrl)}</>}
      , shared under {link('CC BY-SA 4.0', LICENSE_URL)}. Formatting removed and text split into passages.
    </p>
  );
};

