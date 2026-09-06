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

/**
 * 原生侧会给出三种不同的原因（组合键解析不了、修饰键不支持、状态读不出来），
 * 一律说成「被别的应用占用」会把用户支到完全错误的方向。
 */
it('原生给出的具体原因原样呈现，拿不到原因时才回落到占用提示', async () => {
  const invoke = vi.fn().mockRejectedValue('window-shortcut-parse-failed');
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke });
  await expect(registerWindowShortcut('alt|shift|KeyW')).rejects.toThrow(
    'window-shortcut-parse-failed',
  );
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke: vi.fn().mockRejectedValue(new Error('')) });
  await expect(registerWindowShortcut('alt|shift|KeyW')).rejects.toThrow(/占用/);
});
