// @vitest-environment jsdom
/**
 * **浏览器里也点得着本机目录**：从界面一路接到 `path.browse` 的那条降级路。
 *
 * 桌面壳里挑目录走原生选择器；浏览器里没有对等物（`showDirectoryPicker` 交不出绝对
 * 路径，理由在 `pick-folder.ts`）。这一组守的是**装配那一格**：没有原生选择器时，
 * 「打开本地文件夹」要落到目录浏览器上，而选中的绝对路径要原样进 `workspace.create`；
 * 有原生选择器时，这条降级路一次都不许被叫到。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/app/App.js';
import { createFakeHost } from '../fake-host.js';

afterEach(() => {
  cleanup();
  delete window.__TOPOS_PICK_FOLDER;
});

const TREE: Readonly<Record<string, unknown>> = {
  '/home/me': {
    path: '/home/me',
    parent: null,
    directories: [{ name: '项目', path: '/home/me/项目' }],
    truncated: false,
    hidden: 0,
  },
  '/home/me/项目': {
    path: '/home/me/项目',
    parent: '/home/me',
    directories: [],
    truncated: false,
    hidden: 0,
  },
};

function hostWithDirectories() {
  const host = createFakeHost();
  const original = host.call.bind(host);
  host.call = async (method, params) => {
    if (method === 'path.browse') {
      host.calls.push(params === undefined ? { method } : { method, params });
      const target = (params?.path as string | undefined) ?? '/home/me';
      return TREE[target] ?? { path: target, parent: null, directories: [] };
    }
    return original(method, params);
  };
  return host;
}

function node(selector: string): HTMLElement {
  const found = document.querySelector(selector);
  if (found === null) {
    throw new Error(`界面上没有 ${selector}`);
  }
  return found as HTMLElement;
}

describe('目录选择的降级路', () => {
  it('没有原生选择器时，打开本地文件夹走目录浏览器，选中的绝对路径原样建工作区', async () => {
    const host = hostWithDirectories();
    const user = userEvent.setup();
    render(<App bridge={host} />);

    await waitFor(() => {
      expect(document.querySelector('[data-workspace-pick]')).not.toBeNull();
    });
    await user.click(node('[data-workspace-pick]'));
    await user.click(node('[data-workspace-open-folder]'));

    await waitFor(() => {
      expect(document.querySelector('[data-folder-entry="/home/me/项目"]')).not.toBeNull();
    });
    await user.click(node('[data-folder-entry="/home/me/项目"]'));
    await waitFor(() => {
      expect(node('[data-folder-path]').getAttribute('data-folder-path')).toBe('/home/me/项目');
    });
    await user.click(node('[data-folder-confirm]'));

    await waitFor(() => {
      expect(host.calls.find((item) => item.method === 'workspace.create')?.params).toMatchObject({
        workspaceId: '项目',
        root: '/home/me/项目',
      });
    });
  });

  it('有原生选择器时用原生，`path.browse` 一次都不该发生', async () => {
    const host = hostWithDirectories();
    window.__TOPOS_PICK_FOLDER = async () => '/tmp/local-ws';
    const user = userEvent.setup();
    render(<App bridge={host} />);

    await waitFor(() => {
      expect(document.querySelector('[data-workspace-pick]')).not.toBeNull();
    });
    await user.click(node('[data-workspace-pick]'));
    await user.click(node('[data-workspace-open-folder]'));

    await waitFor(() => {
      expect(host.calls.find((item) => item.method === 'workspace.create')?.params).toMatchObject({
        workspaceId: 'local-ws',
        root: '/tmp/local-ws',
      });
    });
    expect(host.calls.some((item) => item.method === 'path.browse')).toBe(false);
    expect(document.querySelector('[data-folder-browser]')).toBeNull();
  });
});
