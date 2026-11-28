/**
 * Markdown <-> TipTap HTML bridge. Notes are stored as Markdown; TipTap edits HTML.
 * Uses `marked` / `turndown` (full CommonMark + GFM lists, links, tables) with custom rules for
 * math ($…$, $$…$$) and citation chips ([n]). The previous hand-written converter dropped
 * lists and links on every save.
 */
import { Marked, type TokenizerAndRendererExtension } from 'marked';
import TurndownService from 'turndown';

const attr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const mathBlock: TokenizerAndRendererExtension = {
  name: 'mathBlock',
  level: 'block',
  start: (src) => src.match(/\$\$/)?.index,
  tokenizer(src) {
    const m = /^\$\$([\s\S]+?)\$\$[ \t]*(?:\n|$)/.exec(src);
    if (m) return { type: 'mathBlock', raw: m[0], tex: m[1].trim() };
    return undefined;
  },
  renderer: (t) => `<div data-type="math-block" data-tex="${attr((t as any).tex)}"></div>`,
};

const mathInline: TokenizerAndRendererExtension = {
  name: 'mathInline',
  level: 'inline',
  start: (src) => src.match(/\$/)?.index,
  tokenizer(src) {
    // $x$ with no space just inside the delimiters, not followed by a digit (avoids "$5 and $10")
    const m = /^\$(?!\s)((?:\\.|[^\\$\n])+?)(?<!\s)\$(?!\d)/.exec(src);
    if (m) return { type: 'mathInline', raw: m[0], tex: m[1] };
    return undefined;
  },
  renderer: (t) => `<span data-type="math-inline" data-tex="${attr((t as any).tex)}"></span>`,
};

const citation: TokenizerAndRendererExtension = {
  name: 'citation',
  level: 'inline',
  start: (src) => src.match(/\[\d/)?.index,
  tokenizer(src) {
    const m = /^\[(\d{1,4})\](?![(:])/.exec(src);
    if (m) return { type: 'citation', raw: m[0], index: m[1] };
    return undefined;
  },
  renderer: (t) => `<span data-type="citation-badge" data-index="${(t as any).index}">[${(t as any).index}]</span>`,
};

const md = new Marked({ gfm: true, breaks: false });
md.use({ extensions: [mathBlock, mathInline, citation] });

export function markdownToHtml(markdown: string): string {
  if (!markdown?.trim()) return '<p></p>';
  return md.parse(markdown, { async: false }) as string;
}

const td = new TurndownService({
  headingStyle: 'atx',
  bulletListMarker: '-',
  codeBlockStyle: 'fenced',
  emDelimiter: '*',
  strongDelimiter: '**',
  hr: '---',
});

// Brackets carry meaning here ([n] citations, [[WikiLinks]]); don't backslash-escape them.
const baseEscape = td.escape.bind(td);
td.escape = (s: string) => baseEscape(s).replace(/\\([[\]])/g, '$1');

// Math nodes are empty elements, which turndown discards before custom rules run, so they are
// swapped for letter-only placeholders before conversion and restored afterwards.
const decode = (s: string) =>
  s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

td.addRule('citation', {
  filter: (node) => node.nodeName === 'SPAN' && (node as HTMLElement).getAttribute('data-type') === 'citation-badge',
  replacement: (_c, node) => `[${(node as HTMLElement).getAttribute('data-index') || '1'}]`,
});
td.addRule('strike', {
  filter: ['del', 's'] as any,
  replacement: (c) => `~~${c}~~`,
});
td.addRule('listItem', {
  filter: 'li',
  replacement: (content, node) => {
    const parent = node.parentNode as HTMLElement;
    let prefix = '- ';
    if (parent?.nodeName === 'OL') {
      const start = parseInt(parent.getAttribute('start') || '1', 10);
      prefix = `${start + Array.prototype.indexOf.call(parent.children, node)}. `;
    }
    const body = content.replace(/^\n+/, '').replace(/\n+$/, '').replace(/\n/gm, `\n${' '.repeat(prefix.length)}`);
    return `${prefix}${body}${node.nextSibling ? '\n' : ''}`;
  },
});
// TipTap wraps list item content in <p>; keep lists tight.
td.addRule('listParagraph', {
  filter: (node) => node.nodeName === 'P' && node.parentNode?.nodeName === 'LI',
  replacement: (c, node) => (node.nextSibling ? `${c}\n` : c),
});

export function htmlToMarkdown(html: string): string {
  if (!html || html === '<p></p>') return '';
  const maths: string[] = [];
  const prepared = html
    .replace(/<div[^>]*data-type="math-block"[^>]*?data-tex="([^"]*)"[^>]*>[\s\S]*?<\/div>/g, (_m, tex) => {
      maths.push(`$$\n${decode(tex)}\n$$`);
      return `<p>MATHPLACEHOLDER${maths.length - 1}X</p>`;
    })
    .replace(/<span[^>]*data-type="math-inline"[^>]*?data-tex="([^"]*)"[^>]*>[\s\S]*?<\/span>/g, (_m, tex) => {
      maths.push(`$${decode(tex)}$`);
      return `MATHPLACEHOLDER${maths.length - 1}X`;
    });
  return td
    .turndown(prepared)
    .replace(/MATHPLACEHOLDER(\d+)X/g, (_m, i) => maths[Number(i)] ?? '')
    .replace(/(\w)\\_(\w)/g, '$1_$2')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Normalise Markdown the way a TipTap round-trip would (used to avoid spurious resets). */
export function normalizeMarkdown(markdown: string): string {
  return htmlToMarkdown(markdownToHtml(markdown));
}
