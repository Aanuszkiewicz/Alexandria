// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { generateHTML, generateJSON } from '@tiptap/core';
import { formattingExtensions } from '../components/editor/extensions/formatting';
import { htmlToMarkdown, markdownToHtml } from './markdown';

/** What a note becomes when it's opened in the editor and one character is typed. */
const edited = (md: string) => htmlToMarkdown(generateHTML(generateJSON(markdownToHtml(md), formattingExtensions), formattingExtensions));

describe('editing a note keeps', () => {
  const cases: Record<string, string> = {
    table: '| a | b |\n| --- | :---: |\n| 1 | **2** |\n| x \\| y | `p` |\n| one<br>two |  |',
    'task list': '- [x] done\n- [ ] open',
    image: 'See ![a cat](https://example.com/cat.png "Cat") here',
    generics: 'Use Vec<u8> and List<String> for bytes',
    'angle brackets at a line start': '<u8> is **small**',
    'an escaped entity': 'Write &amp;lt; for a less-than sign',
    'code blocks': '```python\ndef a():\n    return r"foo\\_bar"\n\n\ndef b():\n    x[1] = "<b>"\n```\n\nText',
    'code holding a fence': '````md\n```js\n1\n```\n````',
    'inline code': 'Run `a_b \\_ <x>` and ``a`b``',
    'code in a list': '- item\n  ```\n  a\n\n\n  b\n  ```',
    'line breaks': 'one\ntwo\nthree',
    math: 'Inline $a\\_b < c$ text\n\n$$\nx = \\frac{1}{2}\n$$',
    lists: '1. one\n2. two\n   - nested\n   - more',
    'links and marks': '**bold** *it* ~~no~~ [site](https://example.com) [[Rome]]',
    quote: '> quoted\n> more',
    'headings and rules': '# One\n\n###### Six\n\n---\n\nEnd',
  };
  for (const [name, md] of Object.entries(cases)) {
    it(name, () => {
      const once = edited(md);
      if (name !== 'code in a list') expect(once).toBe(md);
      else for (const line of ['  a', '  b', '- item']) expect(once).toContain(line);
      expect(edited(once)).toBe(once); // and stays that way
    });
  }

  it('checkboxes in a mixed list', () => {
    expect(edited('- [x] done\n- plain')).toBe('- [x] done\n- plain');
  });
});
