import { afterEach, describe, expect, it, vi } from 'vitest';

import { pickFolderPath } from '@/platform/desktop/pick-folder.js';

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
