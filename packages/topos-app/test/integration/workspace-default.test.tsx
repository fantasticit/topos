/**
 * **一打开就该带着一个工作区**：上次选的那个，没有就第一个。
 *
 * 此前 `state.workspaceId` 在用户**显式点过工作区之前一直是空串**。启动路径其实
 * 早就算出了该开哪一个（`loadWorkspaceScope` 里的 `remembered ?? workspaces[0]`），
 * 但那个结论只灌进 live 状态的 `openedWorkspaceId`，reducer 那一份不知道——
 * **两份真相分了家**。
 *
 * 于是每个消费者各自回落，而漏掉回落的那个就坏掉且不报错。实测原话是用户连着三次
 * 报「还是选不到团队」：团队选择器发的是裸的空串，宿主拒
 * `workspaceId 必须是非空字符串`，应用侧 `catch` 把错误吞掉返回空表，
 * 屏幕上看起来就像"这个工作区里没有团队"。**整条链上没有一处报错。**
 *
 * 判据落在 `data-workspace-id` 上：那是 `state.workspaceId` 的直接投影，
 * 比"某个下游清单非空"更根本——下游坏了还有别的原因，这一条只有一个原因。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';

import { createFakeHost } from '../fake-host.js';

afterEach(cleanup);

function hostWith(
  workspaces: readonly { id: string; name: string }[],
  remembered?: string,
): ReturnType<typeof createFakeHost> {
  const host = createFakeHost();
  const inner = host.call.bind(host);
  return Object.assign(host, {
    async call(method: string, params?: Record<string, unknown>): Promise<unknown> {
      if (method === 'workspace.list') {
        return workspaces;
      }
      if (method === 'desktop.settings') {
        return remembered === undefined ? {} : { workspaceId: remembered };
      }
      return inner(method, params);
    },
  });
}

async function pickedWorkspace(): Promise<string> {
  const node = await waitFor(() => {
    const found = document.querySelector('[data-workspace-pick]');
    if (found === null) {
      throw new Error('还没渲染出工作区那一格');
    }
    return found;
  });
  return node.getAttribute('data-workspace-id') ?? '';
}

describe('打开就带着一个工作区', () => {
  it('记着上次开的那个就用它', async () => {
    render(
      <App
        initial={initialState()}
        bridge={hostWith(
          [
            { id: 'w-first', name: '第一个' },
            { id: 'w-last', name: '上次那个' },
          ],
          'w-last',
        )}
      />,
    );

    await waitFor(async () => {
      expect(await pickedWorkspace()).toBe('w-last');
    });
  });

  it('没记着就用第一个——不是空串', async () => {
    render(
      <App
        initial={initialState()}
        bridge={hostWith([
          { id: 'w-first', name: '第一个' },
          { id: 'w-other', name: '另一个' },
        ])}
      />,
    );

    await waitFor(async () => {
      expect(await pickedWorkspace()).toBe('w-first');
    });
  });

  /**
   * 记着的那个已经不存在时**退回第一个**（`loadWorkspaceScope` 早就这么定了）：
   * 打开一个空壳会让用户以为数据没了。
   */
  it('记着的那个已经没了就退回第一个', async () => {
    render(
      <App
        initial={initialState()}
        bridge={hostWith([{ id: 'w-first', name: '第一个' }], 'w-gone')}
      />,
    );

    await waitFor(async () => {
      expect(await pickedWorkspace()).toBe('w-first');
    });
  });

  it('用户点过之后以他点的为准，不被开场默认盖回去', async () => {
    render(
      <App
        initial={{ ...initialState(), workspaceId: 'w-chosen' }}
        bridge={hostWith([{ id: 'w-first', name: '第一个' }], 'w-first')}
      />,
    );

    await waitFor(async () => {
      expect(await pickedWorkspace()).toBe('w-chosen');
    });
  });
});
