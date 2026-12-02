import { expect, it, vi } from 'vitest';
import { saveDesktopBindings } from '@/features/preferences/data/desktop-shortcuts.js';
import { DEFAULT_APP_SHORTCUTS } from '@/features/preferences/model/app-shortcuts.js';

it('宿主保存失败归还原生热键，不公布失败的新值', async () => {
  const write = vi.fn(async () => {
    throw new Error('disk');
  });
  const register = vi.fn(async () => undefined);
  const next = { ...DEFAULT_APP_SHORTCUTS, toggleWindow: 'alt|KeyP' };
  await expect(saveDesktopBindings(write, DEFAULT_APP_SHORTCUTS, next, register)).rejects.toThrow(
    'disk',
  );
  expect(register.mock.calls).toEqual([['alt|KeyP'], [DEFAULT_APP_SHORTCUTS.toggleWindow]]);
});
