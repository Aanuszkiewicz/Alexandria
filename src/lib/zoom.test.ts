// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

const sent = vi.fn((_: number) => Promise.resolve());
vi.mock('../services/tauri', () => ({ api: { setZoom: sent, logUiError: vi.fn() } }));
const press = (key: string, metaKey = true) => window.dispatchEvent(new KeyboardEvent('keydown', { key, metaKey, cancelable: true }));

describe('zoom', () => {
  beforeEach(() => { sent.mockClear(); localStorage.clear(); });

  it('steps with the keyboard, stops at the ends, resets and is remembered', async () => {
    const { initZoom } = await import('./zoom');
    initZoom();
    expect(sent).not.toHaveBeenCalled();
    press('='); press('+');
    expect(sent.mock.calls).toEqual([[1.1], [1.25]]);
    expect(localStorage.getItem('alexandria_zoom')).toBe('125');
    for (let i = 0; i < 9; i++) press('+');
    expect(sent).toHaveBeenLastCalledWith(1.75);
    for (let i = 0; i < 20; i++) press('-');
    expect(sent).toHaveBeenLastCalledWith(0.8);
    press('0');
    expect(sent).toHaveBeenLastCalledWith(1);
    sent.mockClear();
    press('+', false);
    expect(sent).not.toHaveBeenCalled();
  });

  it('restores the saved size, and ignores a bad one', async () => {
    for (const [saved, factor] of [['150', 1.5], ['9999', 1]] as const) {
      vi.resetModules();
      localStorage.setItem('alexandria_zoom', saved);
      (await import('./zoom')).initZoom();
      expect(sent).toHaveBeenLastCalledWith(factor);
    }
  });
});
