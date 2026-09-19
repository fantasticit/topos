// @vitest-environment jsdom
/**
 * **浏览器里也点得着本机目录**：从界面一路接到 `path.browse` 的那条降级路。
 *
 * 桌面壳里挑目录走原生选择器；浏览器里没有对等物（`showDirectoryPicker` 交不出绝对
 * 路径，理由在 `pick-folder.ts`）。这一组守的是**装配那一格**：没有原生选择器时，
 * 「打开本地文件夹」要落到目录浏览器上，而选中的绝对路径要原样进 `workspace.create`；
 * 有原生选择器时，这条降级路一次都不许被叫到。
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';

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

/**
 * **这条才是本次真正要修的那一格。**
 *
 * 「Agent 配置」里的工作目录此前只在桌面壳里点得着：`onPickFolder` 交不交由
 * `canPickFolderPath` 说了算，而浏览器里它恒为假，于是那个按钮**根本不出现**——
 * 而"这个能力没做"与"按钮没接上"在屏幕上不可分辨。
 *
 * 夹具照抄 `agent-collaboration-settings-wire.test.tsx` 里原生那条的那一份，**只去掉
 * 壳注入的 `__TOPOS_PICK_FOLDER`**：那一处差别正是浏览器与桌面壳的全部差别。
 */
function collaborationHost() {
  const bridge = createFakeHost();
  const call = bridge.call.bind(bridge);
  bridge.call = async (method, params) => {
    if (method === 'path.browse') {
      bridge.calls.push(params === undefined ? { method } : { method, params });
      const target = (params?.path as string | undefined) ?? '/home/me';
      return TREE[target] ?? { path: target, parent: null, directories: [] };
    }
    if (method === 'workspace.list') {
      return [{ id: 'main', name: 'main' }];
    }
    if (method === 'summon.current') {
      return { summoned: null };
    }
    if (method === 'agent.list') {
      return { profiles: [] };
    }
    if (method === 'desktop.settings') {
      return { nameSkipped: true, workspaceId: 'main' };
    }
    if (method === 'capability.list') {
      return [
        {
          id: 'team',
          enabled: true,
          selfEnabled: true,
          requires: [],
          packageName: '@topos/plugin-team',
        },
        // 运行时表读的是它那份配置（`topos-agent-runtime` D3），少了它那张表只剩内置。
        {
          id: 'external-agent',
          enabled: true,
          selfEnabled: true,
          requires: [],
          packageName: '@topos/app',
        },
      ];
    }
    if (method === 'external-agent.list') {
      return {
        profiles: [
          {
            id: 'claude',
            name: 'Claude Code',
            provider: 'claude',
            command: '/opt/bin/claude',
            enabled: true,
          },
        ],
        checks: [],
      };
    }
    return call(method, params);
  };
  return bridge;
}

it('浏览器里没有原生选择器，Agent 表单上的工作目录仍然点得着，选中的是绝对路径', async () => {
  const bridge = collaborationHost();
  const user = userEvent.setup();
  render(
    <App
      bridge={bridge}
      initial={{ ...initialState(), workspaceId: 'main', route: 'agent-collaboration' }}
    />,
  );

  await user.click(await screen.findByRole('button', { name: '管理 Agent' }));
  await user.click(await screen.findByRole('button', { name: /添加 Agent/ }));
  await user.click(await screen.findByRole('combobox', { name: '运行时' }));
  await waitFor(() =>
    expect(document.querySelectorAll('.ant-select-item-option-content').length).toBeGreaterThan(0),
  );
  const option = [
    ...document.querySelectorAll<HTMLElement>('.ant-select-item-option-content'),
  ].find((one) => /Claude Code/.test(one.textContent ?? ''));
  await user.click(option as HTMLElement);

  await user.click(await screen.findByRole('button', { name: '选择工作目录' }));
  await waitFor(() => {
    expect(document.querySelector('[data-folder-entry="/home/me/项目"]')).not.toBeNull();
  });
  await user.click(node('[data-folder-entry="/home/me/项目"]'));
  await waitFor(() => {
    expect(node('[data-folder-path]').getAttribute('data-folder-path')).toBe('/home/me/项目');
  });
  await user.click(node('[data-folder-confirm]'));

  await waitFor(() =>
    expect(screen.getByRole('textbox', { name: '工作目录' })).toHaveProperty(
      'value',
      '/home/me/项目',
    ),
  );
});
