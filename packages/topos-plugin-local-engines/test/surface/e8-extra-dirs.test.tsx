/**
 * E8 / U16：输入框工具条「附加目录」。有会话读写会话清单，新任务读写工作区草稿；添加经系统文件夹选择，
 * 取消不改；失效目录标出；这一轮在跑时只读。断言只看数据属性与发给 control 的参数。
 */
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { ExtraDirsAction } from '@/surface/composer/ExtraDirsAction.js';

import { fakeClient } from '@test/surface/support/fake-client.js';

afterEach(() => {
  cleanup();
});

type Row = { path: string; available: boolean };

function rig(options: {
  readonly conversation?: { sessionId: string; phase?: string } | undefined;
  readonly dirs?: Row[];
  readonly picked?: string | null;
}) {
  let dirs: Row[] = options.dirs ?? [];
  const calls: [string, Readonly<Record<string, unknown>>][] = [];
  const { client } = fakeClient({
    platform: {
      'conversation.current': () => {
        if (options.conversation === undefined) {
          throw new Error('没有会话');
        }
        return { pulse: 1, ...options.conversation };
      },
      'workspace.current': () => ({ workspace: { id: 'w1', name: 'w1' } }),
      'folder.pick': () => ({ path: options.picked ?? null }),
    },
    controls: Object.fromEntries(
      ['list', 'add', 'remove'].map((action) => [
        `local-engines.extra-dirs.${action}`,
        (params: Readonly<Record<string, unknown>>) => {
          calls.push([action, params]);
          if (action === 'add') {
            dirs = [...dirs, { path: String(params.path), available: true }];
          }
          if (action === 'remove') {
            dirs = dirs.filter((one) => one.path !== params.path);
          }
          return { dirs };
        },
      ]),
    ),
  });
  const view = render(<ExtraDirsAction client={client} />);
  const q = (selector: string) => document.body.querySelector(selector);
  const trigger = () => view.container.querySelector('[data-extra-dirs-trigger]')!;
  const openPanel = async () => {
    await act(async () => {
      fireEvent.click(trigger());
    });
    await waitFor(() => expect(q('[data-extra-dirs-panel]')).toBeTruthy());
  };
  return { calls, q, trigger, openPanel };
}

it('新任务（没有会话）：读写工作区草稿；添加经文件夹选择，计数随之更新', async () => {
  const r = rig({ picked: '/opt/shared' });
  await waitFor(() => expect(r.calls[0]).toEqual(['list', { workspaceId: 'w1' }]));
  expect(r.trigger().getAttribute('data-count')).toBe('0');
  await r.openPanel();
  expect(r.q('[data-extra-dirs-empty]')).toBeTruthy();
  await act(async () => {
    fireEvent.click(r.q('[data-extra-dirs-add]')!);
  });
  await waitFor(() => expect(r.trigger().getAttribute('data-count')).toBe('1'));
  expect(r.calls.find(([action]) => action === 'add')).toEqual([
    'add',
    { workspaceId: 'w1', path: '/opt/shared' },
  ]);
});

it('有会话：读写会话清单；行尾移除只去掉那一项；文件夹选择取消不改', async () => {
  const r = rig({
    conversation: { sessionId: 's1', phase: 'idle' },
    dirs: [
      { path: '/opt/one', available: true },
      { path: '/opt/two', available: true },
    ],
    picked: null,
  });
  await waitFor(() => expect(r.trigger().getAttribute('data-count')).toBe('2'));
  await r.openPanel();
  await act(async () => {
    fireEvent.click(r.q('[data-extra-dirs-add]')!);
  });
  expect(r.calls.some(([action]) => action === 'add')).toBe(false);
  await act(async () => {
    fireEvent.click(r.q('[data-extra-dir="/opt/one"] [data-extra-dir-remove]')!);
  });
  await waitFor(() => expect(r.trigger().getAttribute('data-count')).toBe('1'));
  expect(r.calls.find(([action]) => action === 'remove')).toEqual([
    'remove',
    { workspaceId: 'w1', sessionId: 's1', path: '/opt/one' },
  ]);
});

it('失效目录标出；这一轮在跑时只读：移除与添加都禁用', async () => {
  const r = rig({
    conversation: { sessionId: 's1', phase: 'running' },
    dirs: [{ path: '/opt/gone', available: false }],
  });
  await waitFor(() => expect(r.trigger().getAttribute('data-count')).toBe('1'));
  await r.openPanel();
  expect(r.q('[data-extra-dir="/opt/gone"]')?.getAttribute('data-missing')).toBe('true');
  expect([
    r.q('[data-extra-dir-remove]')?.hasAttribute('disabled'),
    r.q('[data-extra-dirs-add]')?.hasAttribute('disabled'),
  ]).toEqual([true, true]);
});
