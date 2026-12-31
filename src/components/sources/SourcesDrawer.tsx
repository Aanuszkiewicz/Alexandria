import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookMarked, BookOpen, BookText, ChevronRight, FilePlus2, FileText, FileType, Folder, FolderPlus, Library,
  MessageSquarePlus, Pin, Plus, Search, Trash2, Upload, X,
} from 'lucide-react';
import { PinnedSource, ProjectNote, SourceScope, UserSource } from '../../types';
import { api } from '../../services/tauri';
import { IconButton, Tip } from '../common/Tooltip';
import { activeDrag, DragPayload, endDrag, hasFiles, readDrop, startDrag } from '../../lib/dnd';

type DocRef = { kind: 'notebook' | 'note'; id: string };

interface SidebarProps {
  notebookId: string;
  notebookTitle: string;
  notes: ProjectNote[];
  activeDoc: DocRef | null;
  onOpenDoc: (doc: DocRef) => void;
  onNewNote: (folder?: string) => void;
  onRenameNote: (id: string, title: string) => void;
  onMoveNote: (id: string, folder: string | undefined) => void;
  onDeleteNote: (id: string) => void;
  onReorderNotes: (ids: string[]) => void;
  onImportFiles: (files: File[]) => void;
  pins: PinnedSource[];
  activeSourceTitle?: string;
  onOpenArticle: (title: string) => void;
  onPin: (title: string) => void;
  onUnpin: (id: string) => void;
  onReorderPins: (ids: string[]) => void;
  onAttach: (payload: DragPayload) => void;
  scope: SourceScope;
  onScopeChange: (s: SourceScope) => void;
  corpusPassages: number;
  libraryTitle?: string;
  onChooseLibrary: () => void;
  userSources: UserSource[];
  activeSourceId?: string;
  onAddSources: (files: File[]) => void;
  onOpenUserSource: (id: string, title: string) => void;
  onRemoveSource: (id: string) => void;
  onNoteToSource: (noteId: string) => void;
}

type DropMark = { id: string; pos: 'before' | 'after' } | null;

/** Two-step delete: first click arms, second click (within 3s) deletes. */
function useConfirm() {
  const [armed, setArmed] = useState<string | null>(null);
  const timer = useRef<number | null>(null);
  const ask = (id: string, onConfirm: () => void) => {
    if (armed === id) {
      setArmed(null);
      onConfirm();
      return;
    }
    setArmed(id);
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setArmed(null), 3000);
  };
  return { armed, ask };
}

function reorder(ids: string[], moved: string, target: string, pos: 'before' | 'after'): string[] {
  if (moved === target) return ids;
  const without = ids.filter((id) => id !== moved);
  const idx = without.indexOf(target);
  if (idx === -1) return ids;
  without.splice(pos === 'after' ? idx + 1 : idx, 0, moved);
  return without;
}

export const Sidebar: React.FC<SidebarProps> = (props) => {
  const {
    notebookId, notebookTitle, notes, activeDoc, onOpenDoc, onNewNote, onRenameNote, onMoveNote, onDeleteNote,
    onReorderNotes, onImportFiles, pins, activeSourceTitle, onOpenArticle, onPin, onUnpin, onReorderPins,
    onAttach, scope, onScopeChange, corpusPassages, libraryTitle, onChooseLibrary, userSources, activeSourceId, onAddSources,
    onOpenUserSource, onRemoveSource, onNoteToSource,
  } = props;

  /** Files dragged over the sidebar become sources in its upper half, notes in the lower. */
  const [fileOver, setFileOver] = useState<'source' | 'note' | null>(null);
  const half = (e: React.DragEvent) => {
    const r = e.currentTarget.getBoundingClientRect();
    return e.clientY < r.top + r.height / 2 ? 'source' : 'note';
  };
  const sourceInput = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const fileDepth = useRef(0);

  return (
    <aside
      className="relative flex h-full w-64 shrink-0 flex-col border-r border-studio-border bg-studio-panel"
      onDragEnter={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        fileDepth.current += 1;
        setFileOver(half(e));
      }}
      onDragOver={(e) => {
        if (hasFiles(e)) {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
          setFileOver(half(e));
        }
      }}
      onDragLeave={(e) => {
        if (!hasFiles(e)) return;
        fileDepth.current = Math.max(0, fileDepth.current - 1);
        if (fileDepth.current === 0) setFileOver(null);
      }}
      onDrop={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        fileDepth.current = 0;
        setFileOver(null);
        const files = Array.from(e.dataTransfer.files);
        if (half(e) === 'source') onAddSources(files);
        else onImportFiles(files);
      }}
    >
      <div className="flex-1 overflow-y-auto px-2 pb-3 pt-2">
        <SourcesSection
          key={`src-${notebookId}`}
          pins={pins}
          activeSourceTitle={activeSourceTitle}
          onOpenArticle={onOpenArticle}
          onPin={onPin}
          onUnpin={onUnpin}
          onReorderPins={onReorderPins}
          onAttach={onAttach}
          scope={scope}
          onScopeChange={onScopeChange}
          corpusPassages={corpusPassages}
          libraryTitle={libraryTitle}
          onChooseLibrary={onChooseLibrary}
          userSources={userSources}
          activeSourceId={activeSourceId}
          onOpenUserSource={onOpenUserSource}
          onRemoveSource={onRemoveSource}
          onAddFilesClick={() => sourceInput.current?.click()}
        />
        <NotesSection
          notebookId={notebookId}
          notebookTitle={notebookTitle}
          notes={notes}
          activeDoc={activeDoc}
          onOpenDoc={onOpenDoc}
          onNewNote={onNewNote}
          onRenameNote={onRenameNote}
          onMoveNote={onMoveNote}
          onDeleteNote={onDeleteNote}
          onReorderNotes={onReorderNotes}
          onAttach={onAttach}
          onNoteToSource={onNoteToSource}
          onImportClick={() => fileInput.current?.click()}
        />
      </div>

      <input
        ref={fileInput}
        type="file"
        accept=".md,.markdown,.txt,text/plain,text/markdown"
        multiple
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files || []);
          e.target.value = '';
          if (files.length) onImportFiles(files);
        }}
      />

      <input
        ref={sourceInput}
        type="file"
        accept=".pdf,.md,.markdown,.txt,application/pdf,text/plain,text/markdown"
        multiple
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files || []);
          e.target.value = '';
          if (files.length) onAddSources(files);
        }}
      />

      {fileOver && (
        <div className="pointer-events-none absolute inset-2 z-20 flex flex-col gap-2">
          {([['source', 'Add as sources', 'Searched in every answer · .pdf .md .txt'], ['note', 'Import as notes', 'Editable · .md .txt']] as const).map(([kind, title, hint]) => (
            <div
              key={kind}
              className={`flex flex-1 flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed bg-studio-panel/95 text-center ${
                fileOver === kind ? 'border-studio-accent text-studio-accent-fg' : 'border-studio-border text-studio-muted'
              }`}
            >
              {kind === 'source' ? <BookMarked className="h-6 w-6" /> : <Upload className="h-6 w-6" />}
              <span className="text-xs font-medium text-studio-strong">{title}</span>
              <span className="text-2xs text-studio-muted">{hint}</span>
            </div>
          ))}
        </div>
      )}
    </aside>
  );
};

// ---------------------------------------------------------------------------------------------
// Sources
// ---------------------------------------------------------------------------------------------

const SourcesSection: React.FC<Pick<SidebarProps,
  'pins' | 'activeSourceTitle' | 'onOpenArticle' | 'onPin' | 'onUnpin' | 'onReorderPins' | 'onAttach' | 'scope' | 'onScopeChange' | 'corpusPassages'
  | 'libraryTitle' | 'onChooseLibrary' | 'userSources' | 'activeSourceId' | 'onOpenUserSource' | 'onRemoveSource'
> & { onAddFilesClick: () => void }> = ({
  pins, activeSourceTitle, onOpenArticle, onPin, onUnpin, onReorderPins, onAttach, scope, onScopeChange, corpusPassages,
  libraryTitle, onChooseLibrary, userSources, activeSourceId, onOpenUserSource, onRemoveSource, onAddFilesClick,
}) => {
  const { armed, ask } = useConfirm();
  const [adding, setAdding] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<string[]>([]);
  const [highlight, setHighlight] = useState(0);
  const [mark, setMark] = useState<DropMark>(null);

  useEffect(() => {
    if (!adding) return;
    let live = true;
    const t = window.setTimeout(async () => {
      const r = await api.searchTitles(query, query ? 8 : 50);
      if (live) {
        setResults(r);
        setHighlight(0);
      }
    }, 120);
    return () => { live = false; window.clearTimeout(t); };
  }, [query, adding]);

  const pinnedLower = new Set(pins.map((p) => p.title.toLowerCase()));

  const choose = (title: string) => {
    onPin(title);
    setQuery('');
  };

  return (
    <section className="mb-4">
      <SectionHeader icon={<Library className="h-3.5 w-3.5" />} title="Sources" count={pins.length + userSources.length}>
        <Tip label={scope === 'pinned' ? 'Answers use only the sources listed here' : 'Answers use the whole library and your documents'}>
          <button
            onClick={() => onScopeChange(scope === 'pinned' ? 'all' : 'pinned')}
            disabled={pins.length + userSources.length === 0 && scope === 'all'}
            className={`flex h-6 items-center gap-1 rounded-md px-1.5 text-2xs font-medium transition-colors disabled:opacity-40 ${
              scope === 'pinned' ? 'bg-studio-accent/15 text-studio-accent-fg' : 'text-studio-muted hover:bg-studio-card hover:text-studio-text'
            }`}
          >
            <Pin className="h-3 w-3" />
            {scope === 'pinned' ? 'Only these' : 'All'}
          </button>
        </Tip>
        <IconButton label="Add your documents (.pdf, .md, .txt)" onClick={onAddFilesClick}>
          <Upload className="h-3.5 w-3.5" />
        </IconButton>
        <IconButton label="Pin a library article" onClick={() => setAdding((a) => !a)} active={adding}>
          <Plus className="h-3.5 w-3.5" />
        </IconButton>
      </SectionHeader>

      {adding && (
        <div className="mb-2 rounded-lg border border-studio-border bg-studio-bg">
          <div className="flex items-center gap-1.5 px-2 py-1.5">
            <Search className="h-3.5 w-3.5 shrink-0 text-studio-muted" />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') { e.preventDefault(); setHighlight((h) => Math.min(h + 1, results.length - 1)); }
                if (e.key === 'ArrowUp') { e.preventDefault(); setHighlight((h) => Math.max(h - 1, 0)); }
                if (e.key === 'Enter') {
                  e.preventDefault();
                  const pick = results[highlight];
                  if (pick) choose(pick);
                }
                if (e.key === 'Escape') { setAdding(false); setQuery(''); }
              }}
              placeholder="Search library titles"
              className="w-full bg-transparent text-xs text-studio-strong outline-none placeholder:text-studio-muted"
            />
            <IconButton label="Close" className="!h-5 !w-5" onClick={() => { setAdding(false); setQuery(''); }}>
              <X className="h-3 w-3" />
            </IconButton>
          </div>
          <div className="max-h-56 overflow-y-auto border-t border-studio-border-subtle py-1">
            {results.length === 0 ? (
              <p className="px-2.5 py-2 text-2xs text-studio-muted">{query ? 'No matching articles' : 'Library is empty'}</p>
            ) : (
              results.map((t, i) => {
                const already = pinnedLower.has(t.toLowerCase());
                return (
                  <button
                    key={t}
                    onMouseEnter={() => setHighlight(i)}
                    onClick={() => (already ? onOpenArticle(t) : choose(t))}
                    className={`flex w-full items-center gap-2 px-2.5 py-1 text-left text-xs ${
                      i === highlight ? 'bg-studio-card text-studio-strong' : 'text-studio-text'
                    }`}
                  >
                    <BookOpen className="h-3 w-3 shrink-0 text-studio-muted" />
                    <span className="flex-1 truncate">{t}</span>
                    {already && <Pin className="h-3 w-3 shrink-0 text-studio-accent-fg" />}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}

      {userSources.length > 0 && (
        <ul className="mb-px space-y-px">
          {userSources.map((s) => (
            <li key={s.id}>
              <Row
                active={activeSourceId === s.id}
                icon={s.kind === 'pdf' ? <FileType className="h-3.5 w-3.5" /> : <FileText className="h-3.5 w-3.5" />}
                label={s.embedded > 0 && s.embedded < s.passages ? `${s.title} · ${Math.floor((s.embedded / s.passages) * 100)}%` : s.title}
                tooltip={s.embedded > 0 && s.embedded < s.passages ? 'Ready to use. Still learning its meaning for better matches.' : undefined}
                onClick={() => onOpenUserSource(s.id, s.title)}
                draggable
                onDragStart={(e) => startDrag(e, { kind: 'article', id: s.id, title: s.title, sourceId: s.id })}
                onDragEnd={endDrag}
                armed={armed === s.id}
                actions={
                  <>
                    <IconButton label="Use in chat" className="!h-6 !w-6" onClick={() => onAttach({ kind: 'article', id: s.id, title: s.title, sourceId: s.id })}>
                      <MessageSquarePlus className="h-3.5 w-3.5" />
                    </IconButton>
                    <IconButton
                      label={armed === s.id ? 'Click again to remove' : 'Remove source'}
                      tone="danger"
                      className={`!h-6 !w-6 ${armed === s.id ? '!bg-red-500/15 !text-red-400' : ''}`}
                      onClick={() => ask(s.id, () => onRemoveSource(s.id))}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </IconButton>
                  </>
                }
              />
            </li>
          ))}
        </ul>
      )}

      {pins.length === 0 && userSources.length === 0 && !adding ? (
        <button
          onClick={onAddFilesClick}
          className="flex w-full items-center gap-2 rounded-lg border border-dashed border-studio-border px-2.5 py-2 text-left text-xs text-studio-muted hover:border-studio-accent/40 hover:text-studio-text"
        >
          <Plus className="h-3.5 w-3.5" />
          Add documents to search with the library
        </button>
      ) : (
        <ul className="space-y-px">
          {pins.map((pin) => (
            <li key={pin.id}>
              <DropLine show={mark?.id === pin.id && mark.pos === 'before'} />
              <Row
                active={activeSourceTitle?.toLowerCase() === pin.title.toLowerCase()}
                icon={<BookOpen className="h-3.5 w-3.5" />}
                label={pin.title}
                onClick={() => onOpenArticle(pin.title)}
                draggable
                onDragStart={(e) => startDrag(e, { kind: 'article', id: `article:${pin.title}`, title: pin.title, list: 'pins' })}
                onDragEnd={() => { endDrag(); setMark(null); }}
                onDragOver={(e) => {
                  if (activeDrag()?.list !== 'pins') return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                  const r = e.currentTarget.getBoundingClientRect();
                  setMark({ id: pin.id, pos: e.clientY - r.top < r.height / 2 ? 'before' : 'after' });
                }}
                onDragLeave={() => setMark((m) => (m?.id === pin.id ? null : m))}
                onDrop={(e) => {
                  const p = readDrop(e);
                  if (p?.list !== 'pins' || !mark) return;
                  e.preventDefault();
                  const moved = pins.find((x) => `article:${x.title}` === p.id);
                  if (moved) onReorderPins(reorder(pins.map((x) => x.id), moved.id, pin.id, mark.pos));
                  setMark(null);
                }}
                actions={
                  <>
                    <IconButton label="Use in chat" className="!h-6 !w-6" onClick={() => onAttach({ kind: 'article', id: `article:${pin.title}`, title: pin.title })}>
                      <MessageSquarePlus className="h-3.5 w-3.5" />
                    </IconButton>
                    <IconButton label="Unpin" className="!h-6 !w-6" onClick={() => onUnpin(pin.id)}>
                      <X className="h-3.5 w-3.5" />
                    </IconButton>
                  </>
                }
              />
              <DropLine show={mark?.id === pin.id && mark.pos === 'after'} />
            </li>
          ))}
        </ul>
      )}

      <Tip label={corpusPassages > 0 ? `${corpusPassages.toLocaleString()} passages. Click to choose a library.` : 'Choose a library'} side="right">
        <button onClick={onChooseLibrary} className="mt-2 flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-left text-2xs text-studio-muted hover:bg-studio-card hover:text-studio-text">
          <Library className="h-3 w-3 shrink-0" />
          <span className="truncate">{libraryTitle ?? 'No library'}</span>
        </button>
      </Tip>
    </section>
  );
};

// ---------------------------------------------------------------------------------------------
// Notes
// ---------------------------------------------------------------------------------------------

const NotesSection: React.FC<Pick<SidebarProps,
  'notebookId' | 'notebookTitle' | 'notes' | 'activeDoc' | 'onOpenDoc' | 'onNewNote' | 'onRenameNote' | 'onMoveNote' | 'onDeleteNote' | 'onReorderNotes' | 'onAttach' | 'onNoteToSource'
> & { onImportClick: () => void }> = ({
  notebookId, notebookTitle, notes, activeDoc, onOpenDoc, onNewNote, onRenameNote, onMoveNote, onDeleteNote, onReorderNotes, onAttach, onNoteToSource, onImportClick,
}) => {
  const [renaming, setRenaming] = useState<string | null>(null);
  const [newFolder, setNewFolder] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [mark, setMark] = useState<DropMark>(null);
  const [folderOver, setFolderOver] = useState<string | null>(null);
  const { armed, ask } = useConfirm();

  const groups = useMemo(() => {
    const map = new Map<string, ProjectNote[]>();
    for (const n of notes) {
      const f = n.folder && n.folder !== 'General' ? n.folder : '';
      if (!map.has(f)) map.set(f, []);
      map.get(f)!.push(n);
    }
    const folders = [...map.keys()].filter((k) => k).sort((a, b) => a.localeCompare(b));
    return { loose: map.get('') ?? [], folders: folders.map((f) => ({ name: f, notes: map.get(f)! })) };
  }, [notes]);

  const noteRow = (note: ProjectNote) => (
    <li key={note.id}>
      <DropLine show={mark?.id === note.id && mark.pos === 'before'} />
      {renaming === note.id ? (
        <InlineInput
          initial={note.title}
          onDone={(v) => { setRenaming(null); if (v) onRenameNote(note.id, v); }}
        />
      ) : (
        <Row
          active={activeDoc?.kind === 'note' && activeDoc.id === note.id}
          icon={<FileText className="h-3.5 w-3.5" />}
          label={note.title}
          onClick={() => onOpenDoc({ kind: 'note', id: note.id })}
          onDoubleClick={() => setRenaming(note.id)}
          tooltip="Double-click to rename"
          draggable
          onDragStart={(e) => startDrag(e, { kind: 'note', id: note.id, title: note.title, list: 'notes' })}
          onDragEnd={() => { endDrag(); setMark(null); setFolderOver(null); }}
          onDragOver={(e) => {
            if (activeDrag()?.list !== 'notes') return;
            e.preventDefault();
            e.stopPropagation();
            e.dataTransfer.dropEffect = 'move';
            const r = e.currentTarget.getBoundingClientRect();
            setMark({ id: note.id, pos: e.clientY - r.top < r.height / 2 ? 'before' : 'after' });
          }}
          onDragLeave={() => setMark((m) => (m?.id === note.id ? null : m))}
          onDrop={(e) => {
            const p = readDrop(e);
            if (p?.list !== 'notes' || !mark) return;
            e.preventDefault();
            e.stopPropagation();
            const target = notes.find((n) => n.id === note.id);
            const moved = notes.find((n) => n.id === p.id);
            if (moved && target && (moved.folder || '') !== (target.folder || '')) onMoveNote(moved.id, target.folder);
            onReorderNotes(reorder(notes.map((n) => n.id), p.id, note.id, mark.pos));
            setMark(null);
          }}
          actions={
            <>
              <IconButton label="Use in chat" className="!h-6 !w-6" onClick={() => onAttach({ kind: 'note', id: note.id, title: note.title })}>
                <MessageSquarePlus className="h-3.5 w-3.5" />
              </IconButton>
              <IconButton label="Add to sources" className="!h-6 !w-6" onClick={() => onNoteToSource(note.id)}>
                <BookMarked className="h-3.5 w-3.5" />
              </IconButton>
              <IconButton
                label={armed === note.id ? 'Click again to delete' : 'Delete'}
                tone="danger"
                className={`!h-6 !w-6 ${armed === note.id ? '!bg-red-500/15 !text-red-400' : ''}`}
                onClick={() => ask(note.id, () => onDeleteNote(note.id))}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </IconButton>
            </>
          }
          armed={armed === note.id}
        />
      )}
      <DropLine show={mark?.id === note.id && mark.pos === 'after'} />
    </li>
  );

  return (
    <section>
      <SectionHeader icon={<BookText className="h-3.5 w-3.5" />} title="Notes" count={notes.length}>
        <IconButton label="Import .md / .txt" onClick={onImportClick}>
          <Upload className="h-3.5 w-3.5" />
        </IconButton>
        <IconButton label="New folder" onClick={() => setNewFolder('')}>
          <FolderPlus className="h-3.5 w-3.5" />
        </IconButton>
        <IconButton label="New note" onClick={() => onNewNote()}>
          <FilePlus2 className="h-3.5 w-3.5" />
        </IconButton>
      </SectionHeader>

      <ul className="space-y-px">
        {/* The notebook's own page */}
        <li>
          <Row
            active={activeDoc?.kind === 'notebook'}
            icon={<BookText className="h-3.5 w-3.5" />}
            label={notebookTitle}
            strong
            tooltip="Notebook page"
            onClick={() => onOpenDoc({ kind: 'notebook', id: notebookId })}
            draggable
            onDragStart={(e) => startDrag(e, { kind: 'note', id: notebookId, title: notebookTitle })}
            onDragEnd={endDrag}
            actions={
              <IconButton label="Use in chat" className="!h-6 !w-6" onClick={() => onAttach({ kind: 'note', id: notebookId, title: notebookTitle })}>
                <MessageSquarePlus className="h-3.5 w-3.5" />
              </IconButton>
            }
          />
        </li>

        {newFolder !== null && (
          <li>
            <InlineInput
              initial=""
              placeholder="Folder name"
              icon={<Folder className="h-3.5 w-3.5" />}
              onDone={(v) => { setNewFolder(null); if (v) onNewNote(v); }}
            />
          </li>
        )}

        {groups.folders.map((g) => {
          const isCollapsed = collapsed[g.name];
          return (
            <li key={`f:${g.name}`}>
              <div
                onDragOver={(e) => {
                  if (activeDrag()?.list !== 'notes') return;
                  e.preventDefault();
                  setFolderOver(g.name);
                }}
                onDragLeave={() => setFolderOver((f) => (f === g.name ? null : f))}
                onDrop={(e) => {
                  const p = readDrop(e);
                  setFolderOver(null);
                  if (p?.list !== 'notes') return;
                  e.preventDefault();
                  onMoveNote(p.id, g.name);
                }}
                className={`group flex h-7 items-center gap-1 rounded-md px-1.5 text-xs text-studio-muted ${
                  folderOver === g.name ? 'bg-studio-accent/10 ring-1 ring-studio-accent/40' : 'hover:bg-studio-card'
                }`}
              >
                <button className="flex min-w-0 flex-1 items-center gap-1" onClick={() => setCollapsed((c) => ({ ...c, [g.name]: !c[g.name] }))}>
                  <ChevronRight className={`h-3 w-3 shrink-0 transition-transform ${isCollapsed ? '' : 'rotate-90'}`} />
                  <Folder className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate font-medium">{g.name}</span>
                  <span className="ml-1 text-2xs opacity-70">{g.notes.length}</span>
                </button>
                <IconButton label={`New note in ${g.name}`} className="!h-6 !w-6 opacity-0 group-hover:opacity-100" onClick={() => onNewNote(g.name)}>
                  <Plus className="h-3.5 w-3.5" />
                </IconButton>
              </div>
              {!isCollapsed && <ul className="ml-3 space-y-px border-l border-studio-border-subtle pl-1">{g.notes.map(noteRow)}</ul>}
            </li>
          );
        })}

        {/* Dropping on the loose area moves a note out of its folder */}
        <li
          onDragOver={(e) => {
            if (activeDrag()?.list === 'notes') e.preventDefault();
          }}
          onDrop={(e) => {
            const p = readDrop(e);
            if (p?.list !== 'notes') return;
            const n = notes.find((x) => x.id === p.id);
            if (n?.folder) onMoveNote(n.id, undefined);
          }}
        >
          <ul className="space-y-px">{groups.loose.map(noteRow)}</ul>
        </li>
      </ul>
    </section>
  );
};

// ---------------------------------------------------------------------------------------------
// Shared bits
// ---------------------------------------------------------------------------------------------

const SectionHeader: React.FC<{ icon: React.ReactNode; title: string; count?: number; children?: React.ReactNode }> = ({ icon, title, count, children }) => (
  <div className="mb-1 flex h-7 items-center justify-between px-1.5">
    <div className="flex items-center gap-1.5 text-2xs font-semibold uppercase tracking-wide text-studio-muted">
      {icon}
      <span>{title}</span>
      {!!count && <span className="font-normal normal-case tracking-normal opacity-70">{count}</span>}
    </div>
    <div className="flex items-center gap-0.5">{children}</div>
  </div>
);

const DropLine: React.FC<{ show: boolean }> = ({ show }) =>
  show ? <div className="mx-2 h-0.5 rounded-full bg-studio-accent" /> : null;

interface RowProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'onClick'> {
  active?: boolean;
  icon: React.ReactNode;
  label: string;
  strong?: boolean;
  tooltip?: string;
  actions?: React.ReactNode;
  armed?: boolean;
  onClick: () => void;
  draggable?: boolean;
}

const Row: React.FC<RowProps> = ({ active, icon, label, strong, tooltip, actions, armed, onClick, className = '', ...rest }) => {
  const body = (
    <div
      role="button"
      tabIndex={0}
      onClick={onClick}
      onKeyDown={(e) => { if (e.key === 'Enter') onClick(); }}
      {...rest}
      className={`group flex h-7 cursor-default items-center gap-2 rounded-md px-2 text-xs transition-colors ${
        active ? 'bg-studio-card text-studio-strong' : 'text-studio-text hover:bg-studio-card/70'
      } ${armed ? 'ring-1 ring-red-500/40' : ''} ${className}`}
    >
      <span className={`shrink-0 ${active ? 'text-studio-accent-fg' : 'text-studio-muted'}`}>{icon}</span>
      <span className={`min-w-0 flex-1 truncate ${strong ? 'font-medium' : ''}`}>{label}</span>
      {actions && (
        <span className={`flex shrink-0 items-center ${armed ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'}`}>
          {actions}
        </span>
      )}
    </div>
  );
  return tooltip ? <Tip label={tooltip} side="right" delay={700}>{body}</Tip> : body;
};

const InlineInput: React.FC<{ initial: string; placeholder?: string; icon?: React.ReactNode; onDone: (value: string | null) => void }> = ({
  initial, placeholder, icon, onDone,
}) => {
  const [v, setV] = useState(initial);
  const done = useRef(false);
  const finish = (value: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(value?.trim() || null);
  };
  return (
    <div className="flex h-7 items-center gap-2 rounded-md bg-studio-bg px-2 ring-1 ring-studio-accent/50">
      <span className="text-studio-muted">{icon ?? <FileText className="h-3.5 w-3.5" />}</span>
      <input
        autoFocus
        value={v}
        placeholder={placeholder}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setV(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') finish(v);
          if (e.key === 'Escape') finish(null);
        }}
        onBlur={() => finish(v)}
        className="w-full bg-transparent text-xs text-studio-strong outline-none placeholder:text-studio-muted"
      />
    </div>
  );
};
