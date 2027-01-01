interface Named { id: string; title: string }

export type LinkTarget =
  | { kind: 'note' | 'notebook' | 'source'; id: string; title: string }
  | { kind: 'article'; title: string };

/**
 * What `[[title]]` opens: a note in this notebook, its main page, one of the user's own sources, or
 * else the library article of that name. Never the page the link is on, so a note called "Rome" can
 * still link to the article on Rome.
 */
export function resolveLink(
  title: string,
  from: { notes: Named[]; notebook?: Named; sources: Named[]; openId: string }
): LinkTarget {
  const wanted = title.trim().toLowerCase();
  const named = (x: Named) => x.id !== from.openId && x.title.trim().toLowerCase() === wanted;
  const note = from.notes.find(named);
  if (note) return { kind: 'note', id: note.id, title: note.title };
  if (from.notebook && named(from.notebook)) return { kind: 'notebook', id: from.notebook.id, title: from.notebook.title };
  const source = from.sources.find(named);
  if (source) return { kind: 'source', id: source.id, title: source.title };
  return { kind: 'article', title: title.trim() };
}
