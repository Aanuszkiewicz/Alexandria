import { Node, mergeAttributes } from '@tiptap/core';
import katex from 'katex';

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
    return ({ node, editor }) => {
      const dom = document.createElement('div');
      dom.className = 'math-block-container my-3 text-center cursor-pointer select-all group relative';
      dom.setAttribute('data-type', 'math-block');
      dom.setAttribute('data-tex', node.attrs.tex || '');
      dom.title = 'Double-click to edit LaTeX formula';

      const render = (tex: string) => {
        try {
          dom.innerHTML = katex.renderToString(tex || '', {
            displayMode: true,
            throwOnError: false,
          });
        } catch {
          dom.textContent = tex || '';
        }
      };

      render(node.attrs.tex);

      dom.ondblclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        const currentTex = node.attrs.tex || '';
        const newTex = window.prompt('Edit LaTeX equation:', currentTex);
        if (newTex !== null && newTex !== currentTex) {
          const pos = editor.view.posAtDOM(dom, 0);
          editor.commands.command(({ tr }) => {
            tr.setNodeMarkup(pos, undefined, { tex: newTex });
            return true;
          });
        }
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
    return ({ node, editor }) => {
      const dom = document.createElement('span');
      dom.className = 'inline-math px-1 py-0.5 rounded text-amber-200/90 font-serif cursor-pointer hover:bg-amber-500/10 select-all';
      dom.setAttribute('data-type', 'math-inline');
      dom.setAttribute('data-tex', node.attrs.tex || '');
      dom.title = 'Double-click to edit inline LaTeX formula';

      const render = (tex: string) => {
        try {
          dom.innerHTML = katex.renderToString(tex || '', {
            displayMode: false,
            throwOnError: false,
          });
        } catch {
          dom.textContent = `$${tex}$`;
        }
      };

      render(node.attrs.tex);

      dom.ondblclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        const currentTex = node.attrs.tex || '';
        const newTex = window.prompt('Edit inline LaTeX equation:', currentTex);
        if (newTex !== null && newTex !== currentTex) {
          const pos = editor.view.posAtDOM(dom, 0);
          editor.commands.command(({ tr }) => {
            tr.setNodeMarkup(pos, undefined, { tex: newTex });
            return true;
          });
        }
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
