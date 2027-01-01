// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfirmDialog, confirmDelete } from './ConfirmDialog';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
const dialog = () => document.querySelector('[role="alertdialog"]');
const button = (name: string) => Array.from(document.querySelectorAll('button')).find((b) => b.textContent === name)!;
const ask = async () => {
  let answer!: Promise<boolean>;
  await act(async () => { answer = confirmDelete('Delete the chat “Rome”?', 'This can’t be undone.'); });
  return { answer };
};

beforeEach(async () => {
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root.render(<ConfirmDialog />));
});
afterEach(async () => { await act(async () => root.unmount()); document.body.innerHTML = ''; });

describe('confirming a delete', () => {
  it('names what goes and starts on Cancel', async () => {
    await ask();
    expect(dialog()?.textContent).toContain('Delete the chat “Rome”?');
    expect(document.activeElement).toBe(button('Cancel'));
  });

  it('goes ahead only on the delete button', async () => {
    for (const [name, yes] of [['Delete', true], ['Cancel', false]] as const) {
      const { answer } = await ask();
      await act(async () => button(name).click());
      expect(await answer).toBe(yes);
      expect(dialog()).toBeNull();
    }
  });

  it('backs out on Escape without closing the window underneath', async () => {
    const underneath = vi.fn();
    window.addEventListener('keydown', underneath);
    const { answer } = await ask();
    await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    window.removeEventListener('keydown', underneath);
    expect(await answer).toBe(false);
    expect(underneath).not.toHaveBeenCalled();
  });

  it('keeps menus open that close on an outside press', async () => {
    const outside = vi.fn();
    document.addEventListener('mousedown', outside);
    await ask();
    await act(async () => { button('Delete').dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); });
    document.removeEventListener('mousedown', outside);
    expect(outside).not.toHaveBeenCalled();
  });
});
