import { Node, mergeAttributes } from '@tiptap/core';
import katex from 'katex';
import { cleanTexForKatex } from '../../common/MarkdownMathView';

/** A small box under the formula for its LaTeX. Enter or clicking away saves; Esc cancels. */
function editTex(anchor: HTMLElement, tex: string, onSave: (tex: string) => void) {
  const box = document.createElement('textarea');
  box.value = tex;
  box.rows = Math.min(8, tex.split('\n').length + 1);
  box.setAttribute('aria-label', 'LaTeX formula');
  box.className = 'fixed z-[60] w-80 rounded-lg border border-studio-border bg-studio-panel p-2 font-mono text-xs text-studio-strong shadow-pop outline-none';
  const r = anchor.getBoundingClientRect();
  box.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - 336))}px`;
  box.style.top = `${Math.max(8, Math.min(r.bottom + 6, window.innerHeight - 160))}px`;
  let open = true;
  const close = (save: boolean) => {
    if (!open) return;
    open = false;
    const next = box.value.trim();
    box.remove();
    if (save && next && next !== tex) onSave(next);
  };
  box.onkeydown = (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') close(false);
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); close(true); }
  };
  box.onblur = () => close(true);
  document.body.append(box);
  box.focus();
  box.select();
}

export const MathBlock = Node.create({
  name: 'mathBlock',
  group: 'block',
  atom: true,
  draggable: true,
  selectable: true,

  addAttributes() {
    return {
      tex: {
        default: '',
        parseHTML: (element) => element.getAttribute('data-tex') || '',
        renderHTML: (attributes) => ({
          'data-type': 'math-block',
          'data-tex': attributes.tex,
        }),
      },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'div[data-type="math-block"]',
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes({ 'data-type': 'math-block' }, HTMLAttributes)];
  },

  addNodeView() {
    return ({ node, editor, getPos }) => {
      const dom = document.createElement('div');
      dom.className = 'math-block-container my-3 text-center cursor-pointer select-all group relative';
      dom.setAttribute('data-type', 'math-block');
      dom.setAttribute('data-tex', node.attrs.tex || '');
      dom.title = 'Double-click to edit LaTeX formula';

      const render = (tex: string) => {
        const cleaned = cleanTexForKatex(tex || '');
        try {
          dom.innerHTML = katex.renderToString(cleaned, {
            displayMode: true,
            throwOnError: false,
          });
        } catch {
          dom.textContent = cleaned;
        }
      };

      render(node.attrs.tex);

      dom.ondblclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        editTex(dom, dom.getAttribute('data-tex') || '', (tex) => {
          const pos = getPos();
          if (typeof pos !== 'number') return;
          editor.commands.command(({ tr }) => {
            tr.setNodeMarkup(pos, undefined, { tex });
            return true;
          });
        });
      };

      return {
        dom,
        update: (updatedNode) => {
          if (updatedNode.type.name !== 'mathBlock') return false;
          dom.setAttribute('data-tex', updatedNode.attrs.tex || '');
          render(updatedNode.attrs.tex);
          return true;
        },
      };
    };
  },
});

export const MathInline = Node.create({
  name: 'mathInline',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      tex: {
        default: '',
        parseHTML: (element) => element.getAttribute('data-tex') || '',
        renderHTML: (attributes) => ({
          'data-type': 'math-inline',
          'data-tex': attributes.tex,
        }),
      },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'span[data-type="math-inline"]',
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return ['span', mergeAttributes({ 'data-type': 'math-inline' }, HTMLAttributes)];
  },

  addNodeView() {
    return ({ node, editor, getPos }) => {
      const dom = document.createElement('span');
      dom.className = 'inline-math px-0.5 rounded cursor-pointer hover:bg-studio-card select-all';
      dom.setAttribute('data-type', 'math-inline');
      dom.setAttribute('data-tex', node.attrs.tex || '');
      dom.title = 'Double-click to edit inline LaTeX formula';

      const render = (tex: string) => {
        const cleaned = cleanTexForKatex(tex || '');
        try {
          dom.innerHTML = katex.renderToString(cleaned, {
            displayMode: false,
            throwOnError: false,
          });
        } catch {
          dom.textContent = `$${cleaned}$`;
        }
      };

      render(node.attrs.tex);

      dom.ondblclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        editTex(dom, dom.getAttribute('data-tex') || '', (tex) => {
          const pos = getPos();
          if (typeof pos !== 'number') return;
          editor.commands.command(({ tr }) => {
            tr.setNodeMarkup(pos, undefined, { tex });
            return true;
          });
        });
      };

      return {
        dom,
        update: (updatedNode) => {
          if (updatedNode.type.name !== 'mathInline') return false;
          dom.setAttribute('data-tex', updatedNode.attrs.tex || '');
          render(updatedNode.attrs.tex);
          return true;
        },
      };
    };
  },
});
