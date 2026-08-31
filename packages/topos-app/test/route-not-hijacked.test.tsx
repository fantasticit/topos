/**
 * **模型在说话，不代表用户想看它说话。**
 *
 * `liveDispatch` 收到帧时会 `dispatch({type:'select-session'})`，而 `reduceApp` 的
 * `select-session` 强制 `route: 'transcript'`。流式输出期间 delta 每秒几十条，
 * 于是用户点进资料库 / 连接器 / 工作流，下一帧就把他弹回对话页——那三个页面
 * 在模型说话期间**事实上不可达**。
 *
 * 「没有选中会话时，来帧就跟过去」是对的（那是首次连上）；「已经选中了还跟」
 * 只剩副作用。
 */
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/App.js';
import { initialState } from '@/app-state.js';

import { createFakeHost } from './fake-host.js';

/**
 * 一个会把这几条会话列出来的假宿主。
 *
 * 缺省那份 `session.list` 回空表，于是侧栏一行都不渲染——而侧栏正是"这一帧
 * 被处理过了"唯一看得见的地方（负向断言需要那个正向信号）。
 */
function hostListing(sessionIds: readonly string[]) {
  const host = createFakeHost();
  const original = host.call.bind(host);
  host.call = async (method, params) => {
    if (method === 'session.list') {
      return sessionIds.map((sessionId) => ({
        sessionId,
        workspaceId: 'w',
        phase: 'running',
        pendingRequests: [],
      })) as never;
    }
    return original(method, params);
  };
  return host;
}

afterEach(cleanup);

async function waitUntil(predicate: () => boolean): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > 5_000) {
      throw new Error('等待条件超时');
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 10);
    });
  }
}

function frame(sessionId: string, seq: number) {
  return {
    type: 'frame' as const,
    sessionId,
    frame: {
      v: 1,
      runId: 'r1',
      seq,
      ts: seq,
      kind: 'event',
      event: { type: 'message.delta', channel: 'answer', text: '在写…' },
    },
  };
}

describe('用户正在别的页面上', () => {
  it('当前会话来了新帧，不许把他弹回对话页', async () => {
    const host = hostListing(['s1']);
    render(
      <App
        bridge={host}
        initial={{
          ...initialState(),
          currentSessionId: 's1',
          route: 'plugin:@topos/plugin-artifact:library',
          // 会话要在列表里，侧栏才渲染得出那个正向信号。
          sessions: [{ sessionId: 's1', workspaceId: 'w', phase: 'running', pendingRequests: [] }],
        }}
      />,
    );
    await waitUntil(() => document.querySelector('[data-view]') !== null);

    /*
     * **负向断言不许配固定睡眠**（`rules/coding-standards.md`）：睡 30ms 之后
     * 断言"没跳转"，在慢机器上是假红、在快机器上什么都没证明。
     *
     * 改成给它一个真实的机会去出错：喂完那两帧之后，再喂一帧**会**引起跳转的
     * （当前会话在起始页上的那种），等到跳转真的发生——此刻若前两帧要跳，
     * 它们早就跳了。
     */
    host.emit?.(frame('s1', 1));
    host.emit?.(frame('s1', 2));
    /*
     * **用 `act` 冲刷，不睡固定毫秒数。**
     *
     * 负向断言（"没有跳转"）配一个 `setTimeout(30)` 在慢机器上是假红、在快机器上
     * 什么都没证明。`act` 把 React 手上待处理的更新与微任务全部跑完——这一帧
     * 若要引起跳转，跑完它就已经跳了。
     */
    await act(async () => {});

    expect(document.querySelector('[data-view="transcript"]')).toBeNull();
  });

  /**
   * **在起始页上，也只跟当前那条会话。**
   *
   * 收窄之前的判据是「当前没选中 或 在起始页」——于是用户点了「新建」回到起始页
   * 准备提问时，**上一条还在流式输出的会话**每来一帧都把他拽进那条旧会话。
   * 那不是修好了劫持，是把它换了个方向。
   */
  it('起始页上，别的会话来帧不许把用户拽走', async () => {
    const host = hostListing(['s1', 's-background']);
    render(
      <App
        bridge={host}
        initial={{
          ...initialState(),
          currentSessionId: 's1',
          route: 'launchpad',
          // **两条都要在列表里**：不在列表里的会话不渲染 `data-session-id`，
          // 那时"没被拽走"与"渲染不出来"长得一样，断言等于没断（实测假绿）。
          sessions: [
            { sessionId: 's1', workspaceId: 'w', phase: 'idle', pendingRequests: [] },
            { sessionId: 's-background', workspaceId: 'w', phase: 'running', pendingRequests: [] },
          ],
        }}
      />,
    );
    await waitUntil(() => document.querySelector('[data-view]') !== null);

    host.emit?.(frame('s-background', 1));
    host.emit?.(frame('s-background', 2));
    await act(async () => {});

    expect(document.querySelector('[data-session-id]')?.getAttribute('data-session-id')).toBe('s1');
  });

  it('还没选中任何会话时照旧跟过去——首次连上要落到对话里', async () => {
    const host = createFakeHost();
    render(<App bridge={host} initial={{ ...initialState(), currentSessionId: null }} />);
    await waitUntil(() => document.querySelector('[data-view]') !== null);

    host.emit?.(frame('s9', 1));

    await waitUntil(
      () => document.querySelector('[data-session-id]')?.getAttribute('data-session-id') === 's9',
    );
    expect(document.querySelector('[data-session-id]')?.getAttribute('data-session-id')).toBe('s9');
  });
});
