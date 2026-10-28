// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';

import { connectNativeMaterial } from '@/platform/desktop/native-material.js';

afterEach(() => {
  delete (window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  delete document.documentElement.dataset.translucency;
  delete document.documentElement.dataset.themeSource;
});

it('浏览器不声明原生材质能力', () => {
  const disconnect = connectNativeMaterial(window);
  expect(document.documentElement.dataset.translucency).toBeUndefined();
  disconnect();
});

it('壳报告材质可用后才启用侧栏玻璃，并同步原生主题来源', async () => {
  const invoke = vi.fn(async (command: string) => command === 'native_material_status');
  (window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = { invoke };
  document.documentElement.dataset.themeSource = 'system';
  const disconnect = connectNativeMaterial(window);
  expect(document.documentElement.dataset.translucency).toBe('pending');
  await vi.waitFor(() => expect(document.documentElement.dataset.translucency).toBe('native'));
  expect(invoke).toHaveBeenCalledWith('set_window_theme', { source: 'system' });
  document.documentElement.dataset.themeSource = 'dark';
  await vi.waitFor(() =>
    expect(invoke).toHaveBeenCalledWith('set_window_theme', { source: 'dark' }),
  );
  disconnect();
  expect(document.documentElement.dataset.translucency).toBeUndefined();
});

it('壳未提供材质时保持实色降级', async () => {
  const invoke = vi.fn(async () => false);
  (window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = { invoke };
  const disconnect = connectNativeMaterial(window);
  await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith('native_material_status'));
  expect(document.documentElement.dataset.translucency).toBe('none');
  disconnect();
});

it('连续切换时原生主题调用按顺序提交', async () => {
  let releaseLight!: () => void;
  const lightGate = new Promise<void>((resolve) => {
    releaseLight = resolve;
  });
  const applied: string[] = [];
  const invoke = vi.fn(async (command: string, args?: { source?: string }) => {
    if (command === 'native_material_status') {
      return true;
    }
    if (args?.source === 'light') {
      await lightGate;
    }
    applied.push(args?.source ?? '');
    return undefined;
  });
  (window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = { invoke };
  document.documentElement.dataset.themeSource = 'light';
  const disconnect = connectNativeMaterial(window);
  await vi.waitFor(() =>
    expect(invoke).toHaveBeenCalledWith('set_window_theme', { source: 'light' }),
  );
  document.documentElement.dataset.themeSource = 'dark';
  try {
    await Promise.resolve();
    await Promise.resolve();
    expect(invoke.mock.calls.filter(([command]) => command === 'set_window_theme')).toHaveLength(1);
    expect(applied).toEqual([]);
    releaseLight();
    await vi.waitFor(() => expect(applied).toEqual(['light', 'dark']));
  } finally {
    releaseLight();
    disconnect();
  }
});

it('旧连接的迟到失败不覆盖新连接确认的原生材质', async () => {
  let rejectOld: ((reason: Error) => void) | undefined;
  const oldInvoke = vi.fn(
    () =>
      new Promise<unknown>((_resolve, reject) => {
        rejectOld = reject;
      }),
  );
  (window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {
    invoke: oldInvoke,
  };
  const disconnectOld = connectNativeMaterial(window);
  disconnectOld();

  (window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {
    invoke: vi.fn(async (command: string) => command === 'native_material_status'),
  };
  const disconnectNew = connectNativeMaterial(window);
  await vi.waitFor(() => expect(document.documentElement.dataset.translucency).toBe('native'));
  rejectOld?.(new Error('late failure'));
  await Promise.resolve();

  expect(document.documentElement.dataset.translucency).toBe('native');
  disconnectNew();
});
