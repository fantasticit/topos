/**
 * **界面上「这一段带着谁」只有一份真相。**
 *
 * ## 修之前是什么样
 *
 * 宿主那侧互斥是对的：召唤与旧的小队选择写同一份会话状态。**界面侧却是两份**：旧的小队
 * 选择器读一份、召唤读另一份，之间没有任何互相通知。实测形态：先召唤专家、再从 `/` 选小队
 * → 芯片仍挂着那位专家，而这一轮真正装的是团章，零报错。
 *
 * ## 判据
 *
 * 落在**看得见的后果**上（芯片指着谁），不落在某个 state 上：state 对而后果错，正是这个
 * 形态本身。形态 1（看板读哪块板）随看板迁进团队插件的成员卡界面（硬切 C6-6），由那一侧的
 * `MemberBoardView` 用例守：板按卡上的团队名读，不再经界面的召唤状态。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';

import { createFakeHost } from '../fake-host.js';

afterEach(cleanup);

const REVIEW_TEAM = { provider: '@fixture/roster', id: 'review', lead: 'lead', members: [] };
const DESIGNER = { provider: 'expert-package', id: 'ui-designer', lead: 'UI', members: [] };

/**
 * 一台既召唤得动专家与专家团、也答得出插件共享状态的机器。
 *
 * `summon.current` 是唯一会话召唤状态；看板读取走团队插件控制面。
 */
function machine() {
  const host = createFakeHost();
  const inner = host.call.bind(host);
  let summoned: { provider: string; id: string } | null = null;
  host.call = async (method, params) => {
    await inner(method, params);
    if (method === 'workspace.list') {
      return [{ id: 'w1', name: 'w1' }];
    }
    if (method === 'summon.list') {
      return { experts: [DESIGNER], groups: [REVIEW_TEAM] };
    }
    if (method === 'summon.current') {
      return { summoned };
    }
    if (method === 'summon.select') {
      summoned = { provider: String(params?.provider), id: String(params?.id) };
      return { summoned };
    }
    if (method === 'summon.clear') {
      summoned = null;
      return { summoned: null };
    }
    return inner(method, params);
  };
  return host;
}

/** 一条已经建出来的会话：选中立刻落得下去。 */
function withSession() {
  return {
    ...initialState(),
    workspaceId: 'w1',
    route: 'transcript' as const,
    currentSessionId: 's1',
    sessions: [{ sessionId: 's1', workspaceId: 'w1', phase: 'idle' as const, pendingRequests: [] }],
  };
}

async function openSlash(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  const input = await waitFor(() => {
    const node = document.querySelector('[data-composer-input]') as HTMLElement | null;
    if (node === null) {
      throw new Error('还没渲染出输入框');
    }
    return node;
  });
  input.focus();
  await user.keyboard('/');
}

async function pick(user: ReturnType<typeof userEvent.setup>, selector: string): Promise<void> {
  const row = await waitFor(
    () => {
      const node = document.querySelector(selector) as HTMLElement | null;
      if (node === null) {
        throw new Error(`/ 里没有 ${selector}`);
      }
      return node;
    },
    { timeout: 5_000 },
  );
  await user.click(row);
}

describe('芯片与 / 说的是同一件事', () => {
  /**
   * **先召唤专家、再从 `/` 选团队，芯片要跟着变成那个团队。**
   *
   * 修之前那一下只动旧选择器那一份缓存；召唤那一份不知道人已经换过，于是芯片仍挂着那位
   * 专家，而这一轮真正装的是团章。零报错。
   */
  it('从 / 的团队那一档选一个，芯片跟着换人', async () => {
    const user = userEvent.setup();
    const host = machine();
    render(<App initial={withSession()} bridge={host} />);

    await openSlash(user);
    await pick(
      user,
      '[data-slash-menu] [data-asset-kind="summon-expert"][data-asset-id="ui-designer"]',
    );
    await waitFor(
      () => {
        expect(document.querySelector('[data-summon-chip]')).not.toBeNull();
      },
      { timeout: 5_000 },
    );

    await openSlash(user);
    await pick(user, '[data-slash-menu] [data-asset-kind="summon-group"][data-asset-id="review"]');

    await waitFor(
      () => {
        const chip = document.querySelector('[data-summon-chip]');
        expect(chip?.getAttribute('data-summon-id')).toBe('review');
        expect(chip?.getAttribute('data-summon-kind')).toBe('group');
      },
      { timeout: 5_000 },
    );
  });
});
