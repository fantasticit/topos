import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

import { createFakeHost } from '../fake-host.js';

afterEach(cleanup);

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

describe('设置里的记忆页', () => {
  it('展示两级长期记忆的详情，并把用户编辑写回原记录', async () => {
    const fake = createFakeHost();
    const inner = fake.call.bind(fake);
    const calls: Array<{ method: string; params?: Record<string, unknown> }> = [];
    const bridge = {
      ...fake,
      async call(method: string, params?: Record<string, unknown>) {
        calls.push(params === undefined ? { method } : { method, params });
        if (method === 'workspace.list') {
          return [{ id: 'ws1', name: 'ws1' }];
        }
        if (method === 'model.list') {
          return {
            profiles: [{ id: 'm1', displayName: 'm1', baseUrl: 'x', model: 'y' }],
            currentId: 'm1',
          };
        }
        if (method === 'desktop.settings') {
          return { displayName: '用户', workspaceId: 'ws1' };
        }
        if (method === 'plugin.list') {
          return [
            {
              id: 'fixture.memory',
              controls: [
                'memory.list',
                'memory.update',
                'memory.history',
                'memory.proposals.list',
                'memory.settings.get',
              ],
            },
            { id: 'fixture.desktop-pet', controls: ['desktop-pet.pets.list'] },
          ];
        }
        if (method !== 'plugin.call') {
          return inner(method, params);
        }
        const controlMethod = params?.method;
        const controlParams = params?.params as Record<string, unknown> | undefined;
        if (controlMethod === 'desktop-pet.pets.list') {
          return [];
        }
        if (controlMethod === 'memory.list') {
          return {
            records: controlParams?.scope === 'user' ? [USER_MEMORY] : [WORKSPACE_MEMORY],
            problems:
              controlParams?.scope === 'user'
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
        if (controlMethod === 'memory.proposals.list') {
          return { proposals: [], problems: [] };
        }
        if (controlMethod === 'memory.settings.get') {
          return { proposalFormation: false };
        }
        if (controlMethod === 'memory.update') {
          return { ...USER_MEMORY, ...controlParams, revision: 2, source: 'user', updatedAt: 3 };
        }
        if (controlMethod === 'memory.history') {
          return {
            revisions: [{ operation: 'add', record: USER_MEMORY, at: 1 }],
            problems: [
              {
                scope: 'user',
                key: '2.json',
                code: 'corrupt-record',
                message: '修订损坏',
              },
            ],
          };
        }
        return inner(method, params);
      },
    } as unknown as HostBridge;
    render(<App initial={{ ...initialState(), overlay: 'settings' }} bridge={bridge} />);
    const user = userEvent.setup();

    const pane = await waitFor(() => {
      const found = document.querySelector('[data-settings-pane="memory"]');
      if (found === null) {
        throw new Error('设置里没有记忆入口');
      }
      return found as HTMLElement;
    });
    expect(
      [...document.querySelectorAll('[data-settings-pane]')].map((node) =>
        node.getAttribute('data-settings-pane'),
      ),
    ).toEqual(expect.arrayContaining(['memory', 'diagnostics']));
    await user.click(pane);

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
        calls.find(
          (call) => call.method === 'plugin.call' && call.params?.method === 'memory.update',
        )?.params?.params,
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
});
