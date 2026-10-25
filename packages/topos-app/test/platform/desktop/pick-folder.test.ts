import { afterEach, describe, expect, it, vi } from 'vitest';

import { folderPickerOf, pickFolderPath } from '@/platform/desktop/pick-folder.js';

afterEach(() => {
  delete window.__TOPOS_PICK_FOLDER;
  delete window.__TAURI__;
  delete window.__TAURI_INTERNALS__;
});

describe('选本地文件夹', () => {
  it('优先走壳注入的选目录，取消则没有路径', async () => {
    window.__TOPOS_PICK_FOLDER = async () => '/tmp/local-ws';
    await expect(pickFolderPath(window)).resolves.toBe('/tmp/local-ws');
    window.__TOPOS_PICK_FOLDER = async () => undefined;
    await expect(pickFolderPath(window)).resolves.toBeUndefined();
  });

  it('没有注入时调 Tauri pick_path——那是系统文件管理器', async () => {
    const invoke = vi.fn(async (command: string) => {
      expect(command).toBe('pick_path');
      return '/Users/me/proj';
    });
    window.__TAURI__ = { core: { invoke } };
    await expect(pickFolderPath(window)).resolves.toBe('/Users/me/proj');
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it('用户关掉对话框（null）当成没选', async () => {
    window.__TAURI__ = { core: { invoke: async () => null } };
    await expect(pickFolderPath(window)).resolves.toBeUndefined();
  });

  it('没有 __TAURI__.core 时走 __TAURI_INTERNALS__.invoke', async () => {
    window.__TAURI_INTERNALS__ = {
      invoke: async (command: string) => {
        expect(command).toBe('pick_path');
        return '/tmp/via-internals';
      },
    };
    await expect(pickFolderPath(window)).resolves.toBe('/tmp/via-internals');
  });

  it('没有桌面壳时不把浏览器目录 basename 冒充绝对路径', async () => {
    await expect(pickFolderPath(window)).resolves.toBeUndefined();
  });
});

describe('原生优先，降级顶上', () => {
  it('请求保留原生失败时向调用方抛错，不能把失败当作用户取消', async () => {
    const fallback = vi.fn(async () => '/tmp/fallback');
    window.__TAURI__ = {
      core: { invoke: vi.fn(async () => Promise.reject(new Error('系统选择器无法打开'))) },
    };

    const pick = folderPickerOf(window, fallback, { onFailure: 'throw' });

    await expect(pick?.()).rejects.toThrow('系统选择器无法打开');
    await expect(folderPickerOf(window, fallback)?.()).resolves.toBeUndefined();
    expect(fallback).not.toHaveBeenCalled();
  });

  it('有原生选择器时用原生，那条降级路一次都不该被叫到', async () => {
    const fallback = vi.fn(async () => '/来自降级路');
    window.__TOPOS_PICK_FOLDER = async () => '/tmp/native';

    const pick = folderPickerOf(window, fallback);

    await expect(pick?.()).resolves.toBe('/tmp/native');
    expect(fallback).not.toHaveBeenCalled();
  });

  it('没有原生选择器时才走降级路', async () => {
    const fallback = vi.fn(async () => '/来自降级路');

    const pick = folderPickerOf(window, fallback);

    await expect(pick?.()).resolves.toBe('/来自降级路');
    expect(fallback).toHaveBeenCalledTimes(1);
  });

  it('两条都没有时给不出选择器——界面据此不摆那个按钮', () => {
    expect(folderPickerOf(window, undefined)).toBeUndefined();
  });
});
