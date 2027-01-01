import { expect, it } from 'vitest';
import { resolveLink } from './noteLinks';

const from = {
  notes: [{ id: 'n1', title: 'Rome' }, { id: 'n2', title: 'Packing list' }],
  notebook: { id: 'nb', title: 'Italy trip' },
  sources: [{ id: 's1', title: 'Hotel booking' }, { id: 's2', title: 'Packing list' }],
  openId: 'nb',
};

it('opens notes first, then the main page, own sources and articles', () => {
  expect(resolveLink('packing LIST ', from)).toMatchObject({ kind: 'note', id: 'n2' });
  expect(resolveLink('Italy trip', { ...from, openId: 'n1' })).toMatchObject({ kind: 'notebook', id: 'nb' });
  expect(resolveLink('Hotel booking', from)).toMatchObject({ kind: 'source', id: 's1' });
  expect(resolveLink('Colosseum', from)).toEqual({ kind: 'article', title: 'Colosseum' });
});

it('opens the article from a note of the same name', () => {
  expect(resolveLink('Rome', from)).toMatchObject({ kind: 'note', id: 'n1' });
  expect(resolveLink('Rome', { ...from, openId: 'n1' })).toEqual({ kind: 'article', title: 'Rome' });
});
