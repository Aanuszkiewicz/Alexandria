/**
 * One drag payload format for the whole app.
 *
 * - `application/x-alexandria` carries JSON for in-app targets (chat, sidebar lists).
 * - `text/plain` carries a `[[Title]]` link, so dropping into the editor or any text field
 *   inserts something useful instead of an internal id.
 * - WebKit hides custom MIME data during `dragover`, so the payload is also kept in memory.
 */

export type DragKind = 'note' | 'article';

export interface DragPayload {
  kind: DragKind;
  id: string;
  title: string;
  /** Set for the user's own sources (kind 'article'). */
  sourceId?: string;
  /** Set when the item can be reordered within its list. */
  list?: 'notes' | 'pins';
}

const MIME = 'application/x-alexandria';
let current: DragPayload | null = null;

export function startDrag(e: React.DragEvent, payload: DragPayload) {
  current = payload;
  e.dataTransfer.setData(MIME, JSON.stringify(payload));
  e.dataTransfer.setData('text/plain', `[[${payload.title}]]`);
  e.dataTransfer.effectAllowed = payload.list ? 'copyMove' : 'copy';
}

export function endDrag() {
  current = null;
}

/** Payload of the in-flight drag (works during dragover, unlike dataTransfer.getData). */
export function activeDrag(): DragPayload | null {
  return current;
}

/** Read the payload on drop. Returns null for external drags (files, plain text). */
export function readDrop(e: React.DragEvent): DragPayload | null {
  const raw = e.dataTransfer.getData(MIME);
  if (raw) {
    try {
      return JSON.parse(raw) as DragPayload;
    } catch {
      /* fall through */
    }
  }
  return current;
}

export function hasFiles(e: React.DragEvent): boolean {
  return Array.from(e.dataTransfer.types || []).includes('Files');
}

export function isInternalDrag(e: React.DragEvent): boolean {
  return current !== null || Array.from(e.dataTransfer.types || []).includes(MIME);
}
