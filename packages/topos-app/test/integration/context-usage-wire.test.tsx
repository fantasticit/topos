/**
 * **接线**：上面那些只证明 `ContextUsagePopover` 自己是对的。它得真的从 `App` 拿到
 * 一个**稳定的** `load` 与一个**会变的** `revision`，否则修好的两条一条都到不了用户。
 *
 * ## 两个失败形态，各钉一条
 *
 * 1. `load` 每次渲染都是新函数（`App.tsx` 从前在 JSX 里现造 `contextUsageLoader(...)`）
 *    → 组件把它当成"换了一条会话"，于是每重画一次就清空重拉。模型流式输出期间每秒
 *    重画几十次，展开着的面板于是一直在塌陷与撑开之间跳——用户报的**抖动**。
 * 2. `revision` 没接上 → 一轮跑完了也不重算，环停在上一轮的数——用户报的**进度不增长**。
 *
 * 判据落在**发出去的 RPC 次数**上：重画不该产生新的一问，相位变了该产生一问。
 */
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/app/App.js';

import { createFakeHost } from '../fake-host.js';

afterEach(cleanup);

function usageCalls(host: ReturnType<typeof createFakeHost>): number {
  return host.calls.filter(
    (call) => call.method === 'plugin.call' && call.params?.method === 'context.usage',
  ).length;
}

async function openedSession(): Promise<ReturnType<typeof createFakeHost>> {
  const host = createFakeHost();
  const original = host.call.bind(host);
  host.call = async (method, params) =>
    method === 'session.list'
      ? [{ sessionId: 'sa', workspaceId: 'main', phase: 'idle' }]
      : original(method, params);
  render(<App bridge={host} />);
  await waitFor(() => expect(document.querySelector('[data-session="sa"]')).not.toBeNull());
  fireEvent.click(document.querySelector('[data-session="sa"]') as Element);
  return host;
}

describe('上下文用量接在 App 上', () => {
  it('打开一条会话就问一次——环要有数，不能等用户点开面板', async () => {
    const host = await openedSession();

    await waitFor(() => expect(usageCalls(host)).toBeGreaterThan(0));
    const catalogIndex = host.calls.findIndex((call) => call.method === 'plugin.list');
    const usageIndex = host.calls.findIndex(
      (call) => call.method === 'plugin.call' && call.params?.method === 'context.usage',
    );
    expect(catalogIndex).toBeGreaterThanOrEqual(0);
    expect(usageIndex).toBeGreaterThan(catalogIndex);
    expect(host.calls[usageIndex]).toEqual({
      method: 'plugin.call',
      params: {
        pluginId: 'fixture.context',
        method: 'context.usage',
        params: { workspaceId: 'main', sessionId: 'sa' },
      },
    });
    expect(host.calls.some((call) => call.method === 'session.context-usage')).toBe(false);
  });

  /**
   * **重画不该产生新的一问。** 这条钉的是 `load` 的身份稳定：它从前在 JSX 里现造，
   * 于是每次重画都是一个新函数。这里靠宿主推一批与用量无关的帧来制造重画。
   */
  it('会话没变时，重画多少次都不再问', async () => {
    const host = await openedSession();
    await waitFor(() => expect(usageCalls(host)).toBeGreaterThan(0));
    const before = usageCalls(host);

    for (const seq of [1, 2, 3, 4, 5]) {
      host.emit({
        type: 'frame',
        sessionId: 'sa',
        frame: {
          v: 2,
          runId: 'r1',
          seq,
          ts: seq,
          kind: 'event',
          event: { type: 'message.delta', channel: 'answer', text: `第${String(seq)}段` },
        },
      });
    }
    await waitFor(() => expect(document.body.textContent).toContain('第5段'));

    expect(usageCalls(host)).toBe(before);
  });

  /**
   * **相位变了要重问。** 那是"这一轮跑完了、用量真的变了"的信号，也是环往前走的唯一
   * 时机——服务端那一问要读整份会话日志，按帧拉会把它变成一个持续的重活。
   */
  it('相位变了就重问一次', async () => {
    const host = await openedSession();
    await waitFor(() => expect(usageCalls(host)).toBeGreaterThan(0));
    const before = usageCalls(host);

    host.emit({ type: 'status', sessionId: 'sa', phase: 'running' });

    await waitFor(() => expect(usageCalls(host)).toBe(before + 1));
  });
});

/**
 * **重算信号要收窄到「忙 / 停」两态。**
 *
 * 直接拿相位当信号看着自然，但相位有五档（`idle | running | queued | needs-input |
 * error`），而一轮里每遇到一次工具审批就是 `running ↔ needs-input` 一个来回**两个沿**。
 * 三十个需要审批的工具调用 = 六十多次重算。
 *
 * 那一问不便宜：服务端每次 `readSessionLog` 重读整份日志、`deriveMessages` 重投影一遍，
 * 再逐条估算，全在 sidecar 主线程上（`context.usage`）。一轮之内日志只增不减，
 * 所以按原始相位重复调用在一轮里是 O(n²)——而且正好压在流式输出的同一个事件循环上。
 *
 * 收窄之后一轮固定两次：开跑一次（"我刚发的这句占了多少"），收场一次（"这轮完了多少"）。
 * 审批来回不再触发——那几次本来就是白拉，`running` 那一刻的用量和上一次几乎一样。
 */
describe('重算信号的粒度', () => {
  it('审批来回不再触发重算——那几次是白拉，而那一问要重读整份日志', async () => {
    const host = await openedSession();
    await waitFor(() => expect(usageCalls(host)).toBeGreaterThan(0));

    host.emit({ type: 'status', sessionId: 'sa', phase: 'running' });
    await waitFor(() => expect(usageCalls(host)).toBeGreaterThan(1));
    const afterStart = usageCalls(host);

    /*
     * 一轮里的三次工具审批：六个沿，一次重算都不该产生。
     *
     * **每一沿都等它真的落到 DOM 上再发下一个**（侧栏那行的 `data-phase`）——
     * 否则断言会跑在状态生效之前，得到一个与实现无关的假绿。
     */
    for (const phase of ['needs-input', 'running', 'needs-input', 'running'] as const) {
      host.emit({ type: 'status', sessionId: 'sa', phase });
      await waitFor(() =>
        expect(document.querySelector('[data-session="sa"]')?.getAttribute('data-phase')).toBe(
          phase,
        ),
      );
    }

    expect(usageCalls(host)).toBe(afterStart);
  });

  it('这一轮收场时再算一次——那才是用量真的定下来的时刻', async () => {
    const host = await openedSession();
    await waitFor(() => expect(usageCalls(host)).toBeGreaterThan(0));
    host.emit({ type: 'status', sessionId: 'sa', phase: 'running' });
    await waitFor(() => expect(usageCalls(host)).toBeGreaterThan(1));
    const afterStart = usageCalls(host);

    host.emit({ type: 'status', sessionId: 'sa', phase: 'idle' });

    await waitFor(() => expect(usageCalls(host)).toBe(afterStart + 1));
  });
});
