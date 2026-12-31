import React, { useEffect, useRef, useState } from 'react';
import { Bold, BookOpen, Code, Heading2, Italic, List, Loader2, Quote, SearchCheck, X } from 'lucide-react';
import { useEditor, EditorContent, BubbleMenu, Extension } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Link from '@tiptap/extension-link';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { MathBlock, MathInline } from './extensions/MathExtension';
import { CitationExtension, CitationContext } from './extensions/CitationExtension';
import { CitationEvidence } from '../../types';
import { api } from '../../services/tauri';
import { MarkdownMathView } from '../common/MarkdownMathView';
import { markdownToHtml, htmlToMarkdown } from '../../lib/markdown';
import { Tip } from '../common/Tooltip';
import { formatSectionPath } from '../evidence/SourceNoteCanvas';

export type ViewMode = 'edit' | 'markdown' | 'preview';

interface NotebookCanvasProps {
  notebookId: string;
  content: string;
  onChange: (markdown: string) => void;
  viewMode: ViewMode;
  onViewModeChange: (m: ViewMode) => void;
  evidenceRegistry: Record<number, CitationEvidence>;
  onCitationClick: (evidence: CitationEvidence) => void;
  onWikiLinkClick: (title: string) => void;
  onPinArticle: (title: string) => void;
  pinTitles: string[];
  /** Adds a passage to the notebook's citation registry and returns its number. */
  onRegisterEvidence: (ev: CitationEvidence) => number;
  /** Put the cursor at the end on mount (new notes). */
  autoFocus?: boolean;
}

/** Highlights [[WikiLinks]] and opens them on ⌘/Ctrl-click. */
const WikiLinks = (onOpen: { current: (title: string) => void }) =>
  Extension.create({
    name: 'wikiLinks',
    addProseMirrorPlugins() {
      const find = (doc: any) => {
        const ranges: { from: number; to: number; title: string }[] = [];
        doc.descendants((node: any, pos: number) => {
          if (!node.isText) return;
          for (const m of (node.text as string).matchAll(/\[\[([^\]\n]+)\]\]/g)) {
            ranges.push({ from: pos + (m.index ?? 0), to: pos + (m.index ?? 0) + m[0].length, title: m[1] });
          }
        });
        return ranges;
      };
      return [
        new Plugin({
          key: new PluginKey('wikiLinks'),
          props: {
            decorations: (state) =>
              DecorationSet.create(
                state.doc,
                find(state.doc).map((r) => Decoration.inline(r.from, r.to, { class: 'wikilink', title: '⌘-click to open' }))
              ),
            handleClick: (view, pos, event) => {
              if (!(event.metaKey || event.ctrlKey)) return false;
              const hit = find(view.state.doc).find((r) => pos >= r.from && pos <= r.to);
              if (!hit) return false;
              onOpen.current(hit.title);
              return true;
            },
          },
        }),
      ];
    },
  });

export const NotebookCanvas: React.FC<NotebookCanvasProps> = ({
  content, onChange, viewMode, evidenceRegistry, onCitationClick, onWikiLinkClick, onPinArticle, onRegisterEvidence, autoFocus, notebookId,
}) => {
  const [busy, setBusy] = useState<'cite' | 'verify' | null>(null);
  const [verify, setVerify] = useState<{ claim: string; results: CitationEvidence[] } | null>(null);
  const [note, setNote] = useState<string | null>(null);

  // Refs keep TipTap callbacks (created once) pointed at the latest props.
  const onChangeRef = useRef(onChange);
  const wikiRef = useRef(onWikiLinkClick);
  const lastEmitted = useRef<string>(content);
  /** The markdown the rich editor currently holds (it lags behind while the Markdown view edits). */
  const editorHas = useRef<string>(content);
  const viewModeRef = useRef(viewMode);
  useEffect(() => { viewModeRef.current = viewMode; }, [viewMode]);
  useEffect(() => { onChangeRef.current = onChange; }, [onChange]);
  useEffect(() => { wikiRef.current = onWikiLinkClick; }, [onWikiLinkClick]);

  const editor = useEditor({
    extensions: [
      StarterKit,
      Link.configure({ openOnClick: false, autolink: true }),
      MathBlock,
      MathInline,
      CitationExtension.configure({ evidenceRegistry, onCitationClick, onPinArticle }),
      WikiLinks(wikiRef),
    ],
    content: markdownToHtml(content),
    autofocus: autoFocus ? 'end' : false,
    editorProps: { attributes: { class: 'doc tiptap' } },
    onUpdate: ({ editor }) => {
      const md = htmlToMarkdown(editor.getHTML());
      lastEmitted.current = md;
      editorHas.current = md;
      onChangeRef.current(md);
    },
  });

  // External changes (e.g. "Add to note" from chat) replace the document.
  useEffect(() => {
    if (!editor || content === lastEmitted.current) return;
    lastEmitted.current = content;
    editorHas.current = content;
    queueMicrotask(() => {
      if (!editor.isDestroyed) editor.commands.setContent(markdownToHtml(content), false);
    });
  }, [content, editor]);

  // Edits made in the Markdown view bypass the rich editor. Bring it up to date when leaving that
  // view, or its stale copy would be saved over them on the next keystroke.
  useEffect(() => {
    if (!editor || viewMode === 'markdown' || editorHas.current === content) return;
    editorHas.current = content;
    queueMicrotask(() => {
      if (!editor.isDestroyed) editor.commands.setContent(markdownToHtml(content), false);
    });
  }, [viewMode, content, editor]);

  const flash = (msg: string) => {
    setNote(msg);
    window.setTimeout(() => setNote(null), 2600);
  };

  const selectedText = () => {
    if (!editor) return '';
    const { from, to } = editor.state.selection;
    return editor.state.doc.textBetween(from, to, ' ').trim();
  };

  const insertCitation = (ev: CitationEvidence) => {
    if (!editor) return;
    const index = onRegisterEvidence(ev);
    const { to } = editor.state.selection;
    editor.chain().focus().setTextSelection(to).insertContent({ type: 'citationBadge', attrs: { index } }).run();
  };

  const cite = async () => {
    const claim = selectedText();
    if (claim.length < 3) return;
    setBusy('cite');
    const found = await api.searchCorpus(claim, 1, [], false, notebookId).catch(() => null);
    setBusy(null);
    if (!found) return flash('Search failed. Please try again.');
    const [top] = found;
    if (!top) return flash('No supporting passage found in your library or sources');
    insertCitation(top);
    flash(`Cited ${top.articleTitle}`);
  };

  const runVerify = async () => {
    const claim = selectedText();
    if (claim.length < 3) return;
    setBusy('verify');
    const results = await api.searchCorpus(claim, 3, [], false, notebookId).catch(() => null);
    setBusy(null);
    if (!results) return flash('Search failed. Please try again.');
    setVerify({ claim, results });
  };

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-3xl px-10 py-10">
          {/* Always mounted: unmounting BubbleMenu (tippy) breaks React's DOM bookkeeping, and
              keeping the editor alive preserves undo history across view switches. */}
          <div className={viewMode === 'edit' ? '' : 'hidden'}>
            <CitationContext.Provider value={{ evidenceRegistry, onCitationClick, onPinArticle }}>
              {editor && (
                <BubbleMenu
                  editor={editor}
                  tippyOptions={{ duration: 120, zIndex: 50, maxWidth: 'none' }}
                  shouldShow={({ editor, from, to }) =>
                    viewModeRef.current === 'edit' && from !== to && editor.state.doc.textBetween(from, to, ' ').trim().length > 2
                  }
                >
                  <div className="flex items-center gap-0.5 rounded-lg border border-studio-border bg-studio-panel p-1 shadow-pop">
                    <BubbleBtn label="Cite from library" onClick={cite} busy={busy === 'cite'} text="Cite">
                      <Quote className="h-3.5 w-3.5" />
                    </BubbleBtn>
                    <BubbleBtn label="Find supporting passages" onClick={runVerify} busy={busy === 'verify'} text="Verify">
                      <SearchCheck className="h-3.5 w-3.5" />
                    </BubbleBtn>
                    <span className="mx-0.5 h-4 w-px bg-studio-border" />
                    <BubbleBtn label="Bold" kbd="⌘B" active={editor.isActive('bold')} onClick={() => editor.chain().focus().toggleBold().run()}>
                      <Bold className="h-3.5 w-3.5" />
                    </BubbleBtn>
                    <BubbleBtn label="Italic" kbd="⌘I" active={editor.isActive('italic')} onClick={() => editor.chain().focus().toggleItalic().run()}>
                      <Italic className="h-3.5 w-3.5" />
                    </BubbleBtn>
                    <BubbleBtn label="Heading" active={editor.isActive('heading', { level: 2 })} onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}>
                      <Heading2 className="h-3.5 w-3.5" />
                    </BubbleBtn>
                    <BubbleBtn label="Bullet list" active={editor.isActive('bulletList')} onClick={() => editor.chain().focus().toggleBulletList().run()}>
                      <List className="h-3.5 w-3.5" />
                    </BubbleBtn>
                    <BubbleBtn label="Code" active={editor.isActive('code')} onClick={() => editor.chain().focus().toggleCode().run()}>
                      <Code className="h-3.5 w-3.5" />
                    </BubbleBtn>
                  </div>
                </BubbleMenu>
              )}
              <EditorContent editor={editor} />
            </CitationContext.Provider>
          </div>

          {viewMode === 'markdown' && (
            <textarea
              value={content}
              onChange={(e) => {
                lastEmitted.current = e.target.value;
                onChange(e.target.value);
              }}
              spellCheck={false}
              className="min-h-[70vh] w-full resize-none bg-transparent font-mono text-[13px] leading-relaxed text-studio-text outline-none"
              placeholder="Markdown, with [[WikiLinks]], [1] citations and $math$"
            />
          )}

          {viewMode === 'preview' && (
            <MarkdownMathView
              content={content}
              evidenceRegistry={evidenceRegistry}
              onCitationClick={onCitationClick}
              onPinArticle={onPinArticle}
              onWikiLinkClick={onWikiLinkClick}
            />
          )}
        </div>
      </div>

      {/* Verify results */}
      {verify && (
        <div className="absolute bottom-4 left-1/2 z-30 w-[min(560px,calc(100%-2rem))] -translate-x-1/2 rounded-xl border border-studio-border bg-studio-panel shadow-pop animate-pop">
          <div className="flex items-center justify-between border-b border-studio-border-subtle px-3 py-2">
            <span className="text-xs font-medium text-studio-strong">Closest passages in your library</span>
            <button onClick={() => setVerify(null)} className="rounded p-1 text-studio-muted hover:bg-studio-card hover:text-studio-strong">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          {verify.results.length === 0 ? (
            <p className="px-3 py-3 text-xs text-studio-muted">Nothing in your library mentions this. Treat it as unverified.</p>
          ) : (
            <ul className="max-h-72 divide-y divide-studio-border-subtle overflow-y-auto">
              {verify.results.map((r) => (
                <li key={r.chunkId} className="px-3 py-2.5">
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-medium text-studio-strong">
                      {r.articleTitle} <span className="font-normal text-studio-muted">· {formatSectionPath(r.sectionPath)}</span>
                    </span>
                    <div className="flex shrink-0 items-center gap-1">
                      <Tip label="Open source">
                        <button onClick={() => onCitationClick(r)} className="rounded p-1 text-studio-muted hover:bg-studio-card hover:text-studio-strong">
                          <BookOpen className="h-3.5 w-3.5" />
                        </button>
                      </Tip>
                      <button
                        onClick={() => { insertCitation(r); setVerify(null); }}
                        className="rounded-md bg-studio-accent/15 px-2 py-0.5 text-2xs font-medium text-studio-accent-fg hover:bg-studio-accent/25"
                      >
                        Cite
                      </button>
                    </div>
                  </div>
                  <p className="line-clamp-3 text-xs leading-relaxed text-studio-muted">{r.text}</p>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {note && (
        <div className="pointer-events-none absolute bottom-4 left-1/2 z-30 -translate-x-1/2 rounded-lg border border-studio-border bg-studio-panel px-3 py-1.5 text-xs text-studio-strong shadow-pop animate-pop">
          {note}
        </div>
      )}
    </div>
  );
};

const BubbleBtn: React.FC<{
  label: string; kbd?: string; text?: string; active?: boolean; busy?: boolean; onClick: () => void; children: React.ReactNode;
}> = ({ label, kbd, text, active, busy, onClick, children }) => (
  <Tip label={label} kbd={kbd} side="top">
    <button
      type="button"
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      disabled={busy}
      className={`flex h-7 items-center gap-1 rounded-md px-1.5 text-xs transition-colors ${
        active ? 'bg-studio-accent/15 text-studio-accent-fg' : 'text-studio-text hover:bg-studio-card hover:text-studio-strong'
      }`}
    >
      {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : children}
      {text && <span className="font-medium">{text}</span>}
    </button>
  </Tip>
);
