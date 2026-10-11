// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

import { SkillCatalog } from '@/surface/standalone.js';

beforeAll(() => {
  const getComputedStyle = window.getComputedStyle.bind(window);
  window.getComputedStyle = (element: Element) => getComputedStyle(element);
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: vi.fn(() => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  });
  Object.defineProperty(window, 'ResizeObserver', {
    configurable: true,
    value: class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    },
  });
});

afterEach(cleanup);

function fixtureOf(items: readonly Record<string, unknown>[]) {
  const call = vi.fn(async () => undefined);
  const callControl = vi.fn(
    async (method: string, params?: Readonly<Record<string, unknown>>): Promise<unknown> => {
      if (method === 'skill.list') {
        return items;
      }
      if (method === 'skill.read') {
        return { body: `# ${String(params?.name)}` };
      }
      if (method === 'skill.install-archive') {
        return { installed: ['charts'] };
      }
      return {};
    },
  );
  return {
    client: {
      call,
      callControl,
      subscribe: vi.fn(() => () => undefined),
      report: vi.fn(async () => undefined),
      onInstances: vi.fn(() => () => undefined),
      close: vi.fn(),
    } satisfies PluginSurfaceClient,
    call,
    callControl,
  };
}

const listing = {
  currentWorkspaceId: 'ws-1',
  workspaces: [{ id: 'ws-1', name: '工作区' }],
} as const;

describe('技能插件独立界面', () => {
  it('显示描述并按名称或描述搜索，且每份技能只出现一次', async () => {
    const user = userEvent.setup();
    const fixture = fixtureOf([
      { name: 'research', displayName: '研究', description: '把模糊问题查清楚' },
      { name: 'reviewing', description: '对照清单走查' },
      { name: '手写的' },
    ]);
    const view = render(<SkillCatalog client={fixture.client} listing={listing} />);

    await screen.findByText('把模糊问题查清楚');
    expect(view.container.querySelectorAll('.skill-detail')).toHaveLength(3);
    await user.type(screen.getByLabelText('搜索技能'), '走查');
    expect(screen.queryByText('把模糊问题查清楚')).toBeNull();
    expect(screen.getByText('对照清单走查')).not.toBeNull();
    await user.clear(screen.getByLabelText('搜索技能'));
    await user.type(screen.getByLabelText('搜索技能'), '手写');
    expect(screen.getByText('手写的')).not.toBeNull();
  });

  it('打开已有技能并把修改后的正文写回当前工作区', async () => {
    const user = userEvent.setup();
    const fixture = fixtureOf([{ name: 'research', origin: 'workspace', removable: true }]);
    const view = render(<SkillCatalog client={fixture.client} listing={listing} />);

    await screen.findByText('research');
    await user.click(view.container.querySelector('.skill-detail')!);
    const editor = await screen.findByLabelText('技能正文');
    await user.clear(editor);
    await user.type(editor, '# 新正文');
    await user.click(document.querySelector('.ant-modal-footer .ant-btn-primary')!);

    await waitFor(() => {
      expect(fixture.callControl).toHaveBeenCalledWith('skill.write', {
        workspaceId: 'ws-1',
        name: 'research',
        body: '# 新正文',
      });
    });
  });

  it('只为可删除技能提供删除入口，并经过确认才调用控制面', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const fixture = fixtureOf([
      { name: 'mapping', origin: 'user', removable: true },
      { name: 'research' },
    ]);
    render(<SkillCatalog client={fixture.client} listing={listing} />);

    await screen.findByText('mapping');
    expect(screen.queryByRole('button', { name: '删除research' })).toBeNull();
    await user.click(screen.getByRole('button', { name: '删除mapping' }));
    expect(fixture.callControl).not.toHaveBeenCalledWith('skill.remove', expect.anything());
    await screen.findByText('删除技能 mapping');
    await user.click(document.querySelector('.ant-popconfirm .ant-btn-primary')!);

    await waitFor(() => {
      expect(fixture.callControl).toHaveBeenCalledWith('skill.remove', {
        workspaceId: 'ws-1',
        name: 'mapping',
      });
    });
  });

  /*
   * 承载本界面的外层由 ui-api 客户端收起：它把没被 `preventDefault` / `stopPropagation` 认领的
   * Esc 转成 `surface.dismiss`。这里用同一判据、排在队尾的监听代表那一路。
   */
  it('删除确认气泡开着时 Esc 只收起气泡并认领；再按 Esc 才轮到外层', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const fixture = fixtureOf([{ name: 'mapping', origin: 'user', removable: true }]);
    render(<SkillCatalog client={fixture.client} listing={listing} />);

    await screen.findByText('mapping');
    const remove = screen.getByRole('button', { name: '删除mapping' });
    await user.click(remove);
    const confirmOpen = () =>
      [...document.querySelectorAll('.ant-popconfirm')].some(
        (node) => !node.classList.contains('ant-popover-hidden'),
      );
    await waitFor(() => expect(confirmOpen()).toBe(true));

    const dismissed: string[] = [];
    const platformDismiss = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented && !event.cancelBubble) {
        dismissed.push('outer');
      }
    };
    window.addEventListener('keydown', platformDismiss);
    // 焦点先移进气泡（键盘用户 Tab 进去的样子），收起后应回到触发它的按钮。
    document.querySelector<HTMLElement>('.ant-popconfirm .ant-btn:not(.ant-btn-primary)')?.focus();
    try {
      await user.keyboard('{Escape}');
      await waitFor(() => expect(confirmOpen()).toBe(false));
      expect(dismissed).toEqual([]);
      expect(document.activeElement).toBe(remove);

      await user.keyboard('{Escape}');
      expect(dismissed).toEqual(['outer']);
    } finally {
      window.removeEventListener('keydown', platformDismiss);
    }
  });

  it('同名压缩包必须明确允许覆盖后才安装', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const fixture = fixtureOf([{ name: 'charts' }]);
    render(<SkillCatalog client={fixture.client} listing={listing} />);

    await user.click(await screen.findByRole('button', { name: '安装技能' }));
    const input = document.querySelector('input[type="file"]');
    expect(input).not.toBeNull();
    const file = new File(['abc'], 'charts.zip');
    Object.defineProperty(file, 'arrayBuffer', {
      value: async () => Uint8Array.from([97, 98, 99]).buffer,
    });
    fireEvent.change(input!, { target: { files: [file] } });
    const install = document.querySelector('.ant-modal-footer .ant-btn-primary') as HTMLElement;
    expect(install.getAttribute('disabled')).not.toBeNull();
    await user.click(screen.getByRole('checkbox'));
    await waitFor(() => expect(install.getAttribute('disabled')).toBeNull());
    await user.click(install);

    await waitFor(() => {
      expect(fixture.callControl).toHaveBeenCalledWith('skill.install-archive', {
        name: 'charts.zip',
        bytes: 'YWJj',
        force: true,
      });
    });
  });
});
