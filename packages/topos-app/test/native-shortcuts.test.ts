import { afterEach, expect, it, vi } from 'vitest';
import {
  registerWindowShortcut,
  toggleFullscreen,
  WINDOW_SHORTCUT_FALLBACK,
} from '@/native-shortcuts.js';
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

/*
 * 守的是**跨语言契约的这一半**：五个字面量在 `shortcuts.rs` 里由一条用例各钉一次，在这里
 * 由 `CODES` 再钉一次。两个钉子是各自独立的——改名会红在改动的那一侧（只改 TS 映射键，
 * 红的是这里；只改 Rust 常量值，红的是 `shortcuts.rs`），不是哪一份用例同时看得见两边。
 *
 * 拦得住改名与删除，**拦不住新增**：Rust 那边加一个常量、这边不加映射，两侧都绿而用户
 * 掉到兜底句上。这条口子记在 `openspec/changes/topos-shortcut-settings/design.md` 里。
 *
 * 不断言具体措辞——那会把一次正常的文案打磨变成红灯（`rules/user-facing-copy.md`）。
 */
const CODES = [
  'window-shortcut/unparsable',
  'window-shortcut/unsupported-modifier',
  'window-shortcut/register-failed',
  'window-shortcut/release-failed',
  'window-shortcut/state-unreadable',
] as const;
it.each(CODES)('原生标识 %s 换成一句给人读的话', async (code) => {
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke: vi.fn().mockRejectedValue(code) });
  const reason = await failureReason('alt|shift|KeyW');
  // 认出来了才算数：掉到兜底句上说明这个标识没进映射表，原因和下一步都会给错。
  expect(reason).not.toBe(WINDOW_SHORTCUT_FALLBACK);
  expect(reason).not.toContain('window-shortcut');
});

it('认不出来的原因走兜底，技术串不会漏到界面上', async () => {
  const invoke = vi.fn().mockRejectedValue(new Error('Command set_window_shortcut not found'));
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke });
  const reason = await failureReason('alt|shift|KeyW');
  expect(reason).toBe(WINDOW_SHORTCUT_FALLBACK);
  expect(reason).not.toContain('set_window_shortcut');
});

it('五个标识给出的话互不相同', async () => {
  const codes = CODES;
  const reasons = new Set<string>();
  for (const code of codes) {
    vi.stubGlobal('__TAURI_INTERNALS__', { invoke: vi.fn().mockRejectedValue(code) });
    reasons.add(await failureReason('x'));
  }
  expect(reasons.size).toBe(codes.length);
});
