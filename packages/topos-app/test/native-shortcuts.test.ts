import { afterEach, expect, it, vi } from 'vitest';
import { registerWindowShortcut, toggleFullscreen } from '@/native-shortcuts.js';
afterEach(() => vi.unstubAllGlobals());
it('窗口组合键交给原生注册，失败不冒充保存成功', async () => {
  const invoke = vi.fn().mockRejectedValue(new Error('occupied'));
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke });
  await expect(registerWindowShortcut('alt|shift|KeyW')).rejects.toThrow();
  expect(invoke).toHaveBeenCalledWith('set_window_shortcut', { binding: 'alt|shift|KeyW' });
});
it('桌面全屏走原生窗口，不调用网页全屏', async () => {
  const invoke = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke });
  await toggleFullscreen();
  expect(invoke).toHaveBeenCalledWith('toggle_fullscreen');
});
