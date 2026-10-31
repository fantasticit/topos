// @vitest-environment jsdom
/**
 * 设置弹窗「记忆」那一格的 owner 界面（C2-7，design §23.13 方案 A）：经假的 surface client
 * 挂上整页，行为与迁出前 App 里那一页逐条相同——两级记忆、坏文档提示、编辑写回原记录、修订历史。
 */
import { act, cleanup, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  mountMemorySurface,
  surfaceSchemeOf,
  type MemorySurfaceClient,
} from '@/surface/memory-surface.js';

const USER_MEMORY = {
  id: 'user-1',
  revision: 1,
  scope: 'user',
  recall: 'relevant',
  text: '回答保持简洁',
  tags: ['表达'],
  source: 'model',
  createdAt: 1,
  updatedAt: 1,
} as const;

const WORKSPACE_MEMORY = {
  id: 'workspace-1',
  revision: 2,
  scope: 'workspace',
  recall: 'always',
  text: '构建使用 pnpm',
  tags: ['构建'],
  source: 'user',
  createdAt: 1,
  updatedAt: 2,
} as const;

type Params = Readonly<Record<string, unknown>> | undefined;

function controlReply(method: string, params: Params): unknown {
  if (method === 'memory.list') {
    return {
      records: params?.scope === 'user' ? [USER_MEMORY] : [WORKSPACE_MEMORY],
      problems:
        params?.scope === 'user'
          ? [
              {
                scope: 'user',
                key: 'records/id-626164.json',
                code: 'corrupt-record',
                message: '记录损坏',
              },
            ]
          : [],
    };
  }
  if (method === 'memory.proposals.list') {
    return { proposals: [], problems: [] };
  }
  if (method === 'memory.settings.get') {
    return { proposalFormation: false, proposalFormationBlockedReason: null };
  }
  if (method === 'memory.update') {
    return { ...USER_MEMORY, ...params, revision: 2, source: 'user', updatedAt: 3 };
  }
  if (method === 'memory.history') {
    return {
      revisions: [{ operation: 'add', record: USER_MEMORY, at: 1 }],
      problems: [{ scope: 'user', key: '2.json', code: 'corrupt-record', message: '修订损坏' }],
    };
  }
  throw new Error(`未预期的 control：${method}`);
}

function fakeClient(currentWorkspaceId: string | null) {
  const client = {
    call: vi.fn(async (method: string) => {
      if (method !== 'workspace.list') {
        throw new Error(`未预期的平台能力：${method}`);
      }
      return { currentWorkspaceId, workspaces: [{ id: 'ws1', name: 'ws1' }] };
    }),
    callControl: vi.fn(async (method: string, params?: Readonly<Record<string, unknown>>) =>
      controlReply(method, params),
    ),
    close: vi.fn(),
  } satisfies MemorySurfaceClient;
  return client;
}

let unmount: (() => void) | undefined;

afterEach(() => {
  act(() => unmount?.());
  unmount = undefined;
  cleanup();
  document.body.innerHTML = '';
});

async function mount(client: MemorySurfaceClient): Promise<HTMLElement> {
  const element = document.createElement('div');
  document.body.append(element);
  await act(async () => {
    unmount = await mountMemorySurface(element, client);
  });
  return element;
}

describe('记忆设置界面跟随平台的配色', () => {
  it('平台说暗色就按暗色画；问不到外观时退回亮色，不猜系统设置', async () => {
    const base = fakeClient('ws1');
    const dark: MemorySurfaceClient = {
      ...base,
      call: async (method: string) =>
        method === 'appearance.tokens'
          ? { appearance: { scheme: 'dark' } }
          : { currentWorkspaceId: 'ws1', workspaces: [{ id: 'ws1', name: 'ws1' }] },
    };
    expect(await surfaceSchemeOf(dark)).toBe('dark');
    expect(await surfaceSchemeOf(fakeClient('ws1'))).toBe('light');
  });
});

describe('记忆设置界面', () => {
  it('展示两级长期记忆的详情，并把用户编辑写回原记录', async () => {
    const client = fakeClient('ws1');
    await mount(client);
    const user = userEvent.setup();

    await waitFor(() => {
      expect(
        [...document.querySelectorAll('[data-memory-record]')].map((node) =>
          node.getAttribute('data-memory-record'),
        ),
      ).toEqual(['user-1', 'workspace-1']);
    });
    expect(document.querySelector('[data-memory-record-problems="1"]')).not.toBeNull();
    expect(
      document.querySelector('[data-memory-record="user-1"] [data-memory-text]')?.textContent,
    ).toBe(USER_MEMORY.text);
    expect(
      document
        .querySelector('[data-memory-record="workspace-1"]')
        ?.getAttribute('data-memory-source'),
    ).toBe('user');

    await user.click(document.querySelector('[data-memory-edit="user-1"]')!);
    const text = document.querySelector('[data-memory-editor-text]') as HTMLTextAreaElement;
    const tags = document.querySelector('[data-memory-editor-tags]') as HTMLInputElement;
    await user.clear(text);
    await user.type(text, '只在结论复杂时展开说明');
    await user.clear(tags);
    await user.type(tags, '表达, 已核对');
    await user.click(document.querySelector('[data-memory-save]')!);

    await waitFor(() => {
      expect(
        client.callControl.mock.calls.find(([method]) => method === 'memory.update')?.[1],
      ).toMatchObject({
        id: 'user-1',
        expectedRevision: 1,
        scope: 'user',
        recall: 'relevant',
        workspaceId: 'ws1',
        text: '只在结论复杂时展开说明',
        tags: ['表达', '已核对'],
      });
    });
    await waitFor(() => {
      expect(
        document.querySelector('[data-memory-record="user-1"] [data-memory-text]')?.textContent,
      ).toBe('只在结论复杂时展开说明');
    });
    expect(
      document.querySelector('[data-memory-record="user-1"]')?.getAttribute('data-memory-source'),
    ).toBe('user');
    expect(document.querySelectorAll('[data-memory-record="user-1"]')).toHaveLength(1);

    await user.click(
      document.querySelector('[data-memory-record="user-1"] [aria-label="查看修订历史"]')!,
    );
    await waitFor(() => {
      expect(document.querySelector('[data-memory-history-problems="1"]')).not.toBeNull();
    });
  });

  it('没有当前工作区时只读用户级，且不带工作区参数', async () => {
    const client = fakeClient(null);
    await mount(client);

    await waitFor(() => {
      expect(
        [...document.querySelectorAll('[data-memory-record]')].map((node) =>
          node.getAttribute('data-memory-record'),
        ),
      ).toEqual(['user-1']);
    });
    expect(client.callControl.mock.calls.map(([method, params]) => [method, params])).toEqual([
      ['memory.list', { scope: 'user', includeProblems: true }],
      ['memory.settings.get', undefined],
    ]);
  });

  it('嵌入式挂载不修改宿主文档外观，也不关闭宿主持有的连接', async () => {
    const client = fakeClient('ws1');
    document.documentElement.dataset['scheme'] = 'host-owned';
    await mount(client);
    act(() => unmount?.());
    unmount = undefined;

    expect(document.documentElement.dataset['scheme']).toBe('host-owned');
    expect(client.close).not.toHaveBeenCalled();
  });

  /*
   * 承载这张界面的设置弹窗由 ui-api 客户端收起：它排在界面所有 `window` 监听之后，
   * 把没被 `preventDefault` / `stopPropagation` 认领的 Esc 转成 `surface.dismiss`。
   * 这里用同一判据、同一位置（打开气泡之后才挂、排在队尾）的监听代表那一路。
   */
  it('删除确认气泡开着时 Esc 只收起气泡并认领；再按 Esc 才轮到设置弹窗', async () => {
    await mount(fakeClient('ws1'));
    const user = userEvent.setup();
    const remove = await waitFor(() => {
      const found = document.querySelector<HTMLElement>(
        '[data-memory-record="user-1"] [aria-label="删除记忆"]',
      );
      if (found === null) {
        throw new Error('删除按钮尚未出现');
      }
      return found;
    });
    await user.click(remove);
    const confirmOpen = () =>
      [...document.querySelectorAll('.ant-popconfirm')].some(
        (node) => !node.classList.contains('ant-popover-hidden'),
      );
    await waitFor(() => expect(confirmOpen()).toBe(true));

    const dismissed: string[] = [];
    const platformDismiss = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented && !event.cancelBubble) {
        dismissed.push('settings');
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
      expect(dismissed).toEqual(['settings']);
    } finally {
      window.removeEventListener('keydown', platformDismiss);
    }
  });
});
