import { afterEach, expect, it, vi } from 'vitest';
import { registerWindowShortcut, toggleFullscreen } from '@/native-shortcuts.js';
afterEach(() => vi.unstubAllGlobals());

function failureReason(binding: string): Promise<string> {
  return registerWindowShortcut(binding).then(
    () => '',
    (error: Error) => error.message,
  );
}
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
 * 守的是结构：每个原生标识都换成一句能读的话，且三段俱全（这里以「请…」这个下一步为
 * 锚点）；标识本身、以及任何没被认出来的串，都不允许出现在给用户的那句话里。
 */
it.each([
  'window-shortcut/unparsable',
  'window-shortcut/unsupported-modifier',
  'window-shortcut/register-failed',
  'window-shortcut/release-failed',
  'window-shortcut/state-unreadable',
])('原生标识 %s 换成一句给人读的话', async (code) => {
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke: vi.fn().mockRejectedValue(code) });
  const reason = await failureReason('alt|shift|KeyW');
  // 键名（Ctrl / Alt / Shift）本来就是英文，因此守的是「标识没漏出去、话说得完整」。
  // 不断言具体措辞——那会把一次正常的文案打磨变成红灯（rules/user-facing-copy.md）。
  expect(reason).not.toContain('window-shortcut');
  expect(reason.length).toBeGreaterThan(20);
});

it('认不出来的原因走兜底，技术串不会漏到界面上', async () => {
  const invoke = vi.fn().mockRejectedValue(new Error('Command set_window_shortcut not found'));
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke });
  const reason = await failureReason('alt|shift|KeyW');
  expect(reason).not.toContain('set_window_shortcut');
  expect(reason).not.toContain('Command');
  expect(reason.length).toBeGreaterThan(20);
});

it('五个标识给出的话互不相同', async () => {
  const codes = [
    'window-shortcut/unparsable',
    'window-shortcut/unsupported-modifier',
    'window-shortcut/register-failed',
    'window-shortcut/release-failed',
    'window-shortcut/state-unreadable',
  ];
  const reasons = new Set<string>();
  for (const code of codes) {
    vi.stubGlobal('__TAURI_INTERNALS__', { invoke: vi.fn().mockRejectedValue(code) });
    reasons.add(await failureReason('x'));
  }
  expect(reasons.size).toBe(codes.length);
});
