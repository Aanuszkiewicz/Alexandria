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

/** The one HTML tag Markdown needs (line breaks inside table cells). */
const lineBreak: TokenizerAndRendererExtension = {
  name: 'lineBreak',
  level: 'inline',
  start: (src) => src.match(/<br/i)?.index,
  tokenizer(src) {
    const m = /^<br\s*\/?>/i.exec(src);
    return m ? { type: 'lineBreak', raw: m[0] } : undefined;
  },
  renderer: () => '<br>',
};

const md = new Marked({ gfm: true, breaks: true }); // line breaks as the reading view shows them
md.use({
  extensions: [mathBlock, mathInline, citation, lineBreak],
  // Anything else in angle brackets is text (`Vec<u8>`): as HTML, the editor would drop it.
  tokenizer: { html: () => undefined, tag: () => undefined } as any,
  renderer: {
    list(token) {
      const tasks = token.items.every((i) => i.task);
      const items = token.items.map((i) => {
        const body = this.parser.parse(i.tokens, !!i.loose);
        if (tasks) return `<li data-type="taskItem" data-checked="${!!i.checked}">${body}</li>`;
        return `<li>${i.task ? `[${i.checked ? 'x' : ' '}] ` : ''}${body}</li>`;
      });
      if (tasks) return `<ul data-type="taskList">${items.join('')}</ul>`;
      const tag = token.ordered ? 'ol' : 'ul';
      return `<${tag}${token.ordered && token.start !== 1 ? ` start="${token.start}"` : ''}>${items.join('')}</${tag}>`;
    },
  },
});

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
  br: '',
});

// Brackets carry meaning here ([n] citations, [[WikiLinks]]); don't backslash-escape them.
const baseEscape = td.escape.bind(td);
// A literal "&lt;" must not come back as "<".
td.escape = (s: string) => baseEscape(s).replace(/\\([[\]])/g, '$1').replace(/&(?=#?\w+;)/g, '&amp;');

// Code and math must survive untouched, so they are set aside while the text around them is
// converted and tidied, and put back at the end. Private-use characters mark their places.
let kept: string[] = [];
const keep = (s: string) => `\uE000${kept.push(s) - 1}\uE001`;

function restore(text: string): string {
  return text.replace(/([\uE000\uE002])(\d+)\uE001/g, (_m, mark: string, i: string, at: number, all: string) => {
    const s = kept[Number(i)] ?? '';
    if (mark === '\uE002') return s.replace(/(?<!\\)\|/g, '\\|').replace(/\n/g, ' '); // in a table cell
    // Later lines line up with the first inside a list item or quote.
    const pad = all.slice(all.lastIndexOf('\n', at - 1) + 1, at).replace(/[^>]/g, ' ');
    return s.split('\n').map((l, n) => (n === 0 ? l : l ? pad + l : pad.trimEnd())).join('\n');
  });
}

const longestRun = (s: string, ch: string) => Math.max(0, ...(s.match(new RegExp(`${ch}+`, 'g')) ?? []).map((r) => r.length));

td.addRule('codeBlock', {
  filter: (node) => node.nodeName === 'PRE',
  replacement: (_c, node) => {
    const code = (node.textContent ?? '').replace(/\n$/, '');
    const lang = /language-(\S+)/.exec((node.firstChild as HTMLElement | null)?.className ?? '')?.[1] ?? '';
    const fence = '`'.repeat(Math.max(3, longestRun(code, '`') + 1));
    return `\n\n${keep(`${fence}${lang}\n${code}\n${fence}`)}\n\n`;
  },
});
td.addRule('inlineCode', {
  filter: (node) => node.nodeName === 'CODE' && node.parentNode?.nodeName !== 'PRE',
  replacement: (_c, node) => {
    const code = (node.textContent ?? '').replace(/\n/g, ' ');
    if (!code) return '';
    const ticks = '`'.repeat(longestRun(code, '`') === 1 ? 2 : code.includes('`') ? longestRun(code, '`') + 1 : 1);
    const space = /^`|`$|^ .*[^ ].* $/.test(code) ? ' ' : '';
    return keep(`${ticks}${space}${code}${space}${ticks}`);
  },
});

const cellAlign: Record<string, string> = { left: ':---', center: ':---:', right: '---:' };
td.addRule('tableCell', {
  filter: ['th', 'td'],
  replacement: (content) => `| ${content.trim().replace(/\|/g, '\\|').replace(/\n+/g, '<br>').replace(/\uE000/g, '\uE002')} `,
});
td.addRule('tableRow', {
  filter: 'tr',
  replacement: (content, node) => {
    const first = (node as HTMLElement).closest('table')?.querySelector('tr') === node;
    const cells = Array.from((node as HTMLElement).children);
    const rule = cells.map((c) => `| ${cellAlign[c.getAttribute('align') ?? ''] ?? '---'} `).join('');
    return `${content}|\n${first ? `${rule}|\n` : ''}`;
  },
});
td.addRule('tableSection', { filter: ['thead', 'tbody', 'tfoot'], replacement: (content) => content });
td.addRule('table', { filter: 'table', replacement: (content) => `\n\n${content.trim()}\n\n` });

// Math nodes are empty elements, which turndown discards before custom rules run, so they are set
// aside before conversion.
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
    const task = (node as HTMLElement).getAttribute('data-type') === 'taskItem';
    if (parent?.nodeName === 'OL') {
      const start = parseInt(parent.getAttribute('start') || '1', 10);
      prefix = `${start + Array.prototype.indexOf.call(parent.children, node)}. `;
    }
    const body = content.replace(/^\n+/, '').replace(/\n+$/, '').replace(/\n/gm, `\n${' '.repeat(prefix.length)}`);
    if (task) prefix += (node as HTMLElement).getAttribute('data-checked') === 'true' ? '[x] ' : '[ ] ';
    return `${prefix}${body}${node.nextSibling ? '\n' : ''}`;
  },
});
// TipTap wraps list item content in <p>; keep lists tight.
td.addRule('listParagraph', {
  filter: (node) => {
    const parent = node.parentNode;
    return node.nodeName === 'P' && (parent?.nodeName === 'LI' || (parent?.nodeName === 'DIV' && parent.parentNode?.nodeName === 'LI'));
  },
  replacement: (c, node) => (node.nextSibling ? `${c}\n` : c),
});

export function htmlToMarkdown(html: string): string {
  if (!html || html === '<p></p>') return '';
  kept = [];
  const prepared = html
    .replace(/<div[^>]*data-type="math-block"[^>]*?data-tex="([^"]*)"[^>]*>[\s\S]*?<\/div>/g, (_m, tex) => {
      return `<p>${keep(`$$\n${decode(tex)}\n$$`)}</p>`;
    })
    .replace(/<span[^>]*data-type="math-inline"[^>]*?data-tex="([^"]*)"[^>]*>[\s\S]*?<\/span>/g, (_m, tex) => {
      return keep(`$${decode(tex)}$`);
    });
  const text = td
    .turndown(prepared)
    .replace(/(\w)\\_(\w)/g, '$1_$2')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return restore(text);
}

/** Normalise Markdown the way a TipTap round-trip would (used to avoid spurious resets). */
export function normalizeMarkdown(markdown: string): string {
  return htmlToMarkdown(markdownToHtml(markdown));
}
