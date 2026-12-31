import StarterKit from '@tiptap/starter-kit';
import Link from '@tiptap/extension-link';
import Image from '@tiptap/extension-image';
import Table from '@tiptap/extension-table';
import TableRow from '@tiptap/extension-table-row';
import TableCell from '@tiptap/extension-table-cell';
import TableHeader from '@tiptap/extension-table-header';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import { MathBlock, MathInline } from './MathExtension';

const align = {
  align: {
    default: null,
    parseHTML: (el: HTMLElement) => el.getAttribute('align'),
    renderHTML: (a: Record<string, unknown>) => (a.align ? { align: a.align } : {}),
  },
};

/**
 * Everything Markdown can hold needs a node here: the editor silently drops what it doesn't know,
 * and the next keystroke saves the note without it. `markdown.test.ts` checks the round trip.
 */
export const formattingExtensions = [
  StarterKit,
  Link.configure({ openOnClick: false, autolink: true }),
  Image.configure({ inline: true, allowBase64: true }),
  Table,
  TableRow,
  TableHeader.extend({ addAttributes() { return { ...this.parent?.(), ...align }; } }),
  TableCell.extend({ addAttributes() { return { ...this.parent?.(), ...align }; } }),
  TaskList,
  TaskItem.configure({ nested: true }),
  MathBlock,
  MathInline,
];
