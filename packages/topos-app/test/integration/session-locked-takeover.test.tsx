/**
 * **被占用时，给一句人话和一条出路。**
 *
 * 宿主抛的是「会话 s1 正被 desktop-host pid=4321 占用。」——那是给开发者看的。
 * 用户读到它既不知道 pid 4321 是谁（多半是自己忘了关的另一个窗口），也不知道
 * 下一步该干什么。
 *
 * 判据两条：**说得出该怎么办**，以及**那个按钮真的接管了并把话发出去**。
 *
 * 识别靠错误里的 `code`（`SESSION_LOCKED`），不是匹配中文——文案会改，
 * 码是契约（`control.ts` 的 `failure` 把它放进 `data`）。
 */
import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';
import { RpcError } from '@/platform/host/rpc-client.js';

import { createFakeHost } from '../fake-host.js';

afterEach(cleanup);

type FakeHost = ReturnType<typeof createFakeHost>;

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

/**
 * 第一次 `submit` 撞上占用；接管之后就放行。
 *
 * 自己记调用，**不看 `host.calls`**：那份只记穿透到假宿主的调用，而这里拦下的
 * 方法（`session.takeover` / 第一次 `session.submit`）压根没穿透过去。
 */
const submits: string[] = [];
const takeovers: string[] = [];
/**
 * 卡住 `session.takeover` 的闸。
 *
 * **不卡住就测不出连点**：假宿主立刻返回时，第二下点在一个已经卸载的按钮上，
 * 于是"按钮不上锁"这个缺陷照样绿（变异检验实测）。真实世界里那段窗口就是
 * 一次 RPC 往返。
 */
let takeoverGate: Promise<void> | undefined;
/** 让 `session.takeover` 以失败收场，用来验"失败之后还能再按"。 */
let takeoverFails = false;

function lockedHost(): FakeHost {
  const host = createFakeHost();
  const original = host.call.bind(host);
  let taken = false;
  submits.length = 0;
  takeovers.length = 0;
  takeoverGate = undefined;
  host.call = async (method, params) => {
    if (method === 'workspace.list') {
      return [{ id: 'main', name: 'main' }] as never;
    }
    if (method === 'session.takeover') {
      takeovers.push(String((params as { sessionId?: unknown } | undefined)?.sessionId ?? ''));
      await takeoverGate;
      if (takeoverFails) {
        // 抢的那一下扑空了（另一端又握回去）：**按钮还在**，这正是要守的场景。
        throw new RpcError(-32002, '会话 s1 正被 desktop-host pid=9999 占用。', {
          code: 'SESSION_LOCKED',
        });
      }
      taken = true;
      return { sessionId: 's1' } as never;
    }
    if (method === 'session.submit') {
      submits.push(String((params as { text?: unknown } | undefined)?.text ?? ''));
    }
    if (method === 'session.submit' && !taken) {
      throw new RpcError(-32002, '会话 s1 正被 desktop-host pid=4321 占用。', {
        code: 'SESSION_LOCKED',
      });
    }
    return original(method, params);
  };
  return host;
}

async function sendOnce(): Promise<void> {
  const user = userEvent.setup();
  render(<App bridge={lockedHost()} initial={{ ...initialState() }} />);
  await waitUntil(() => document.querySelector('[data-composer-input]') !== null);
  await user.click(document.querySelector('[data-composer-input]') as HTMLElement);
  await user.keyboard('在吗');
  await user.keyboard('{Meta>}{Enter}{/Meta}');
  await waitUntil(() => document.querySelector('[data-session-locked]') !== null);
}

describe('会话被别端占用', () => {
  it('说的是人话，不是一句 pid', async () => {
    await sendOnce();

    /*
     * 判据两条，都不落在自家文案上（本文件开头那句"文案会改，码是契约"同样约束
     * 这条用例自己）：**走的是被占用那一支**，以及**宿主原话没被吞掉**。
     * 后者是宿主给的数据，不是我们写的字。
     */
    expect(document.querySelector('[data-session-locked]')).not.toBeNull();
    expect(document.querySelector('[data-session-locked]')?.textContent ?? '').toContain(
      'pid=4321',
    );
  });

  it('给得出一个能按的接管入口', async () => {
    await sendOnce();

    expect(document.querySelector('[data-session-takeover]')).not.toBeNull();
  });

  it('按下去真的接管，并且把刚才那句话发出去', async () => {
    const user = userEvent.setup();
    await sendOnce();

    await user.click(document.querySelector('[data-session-takeover]') as HTMLElement);

    // 接管之后**要把刚才那句重发**——否则用户得自己再打一遍，而他刚打过。
    await waitUntil(() => submits.length >= 2);
    expect(submits).toEqual(['在吗', '在吗']);
    expect(takeovers).toHaveLength(1);
    // 这条要走完"发一次 → 被拒 → 接管 → 再发一次"，比别的多一轮往返。
  }, 20_000);

  it('连点两下也只抢一次锁、只发一次', async () => {
    const user = userEvent.setup();
    let release = (): void => undefined;
    await sendOnce();
    takeoverGate = new Promise<void>((resolve) => {
      release = resolve;
    });

    const button = document.querySelector('[data-session-takeover]') as HTMLElement;
    await user.click(button);
    await user.click(button);
    release();

    await waitUntil(() => submits.length >= 2);
    // 第一次提交（被拒）+ 接管后重发一次 = 2。多出来的那一次是手抖抢了第二次锁。
    expect(submits).toEqual(['在吗', '在吗']);
    expect(takeovers).toHaveLength(1);
  }, 20_000);

  it('接管成功之后那条提示就该收走', async () => {
    const user = userEvent.setup();
    await sendOnce();

    await user.click(document.querySelector('[data-session-takeover]') as HTMLElement);

    await waitUntil(() => document.querySelector('[data-session-locked]') === null);
    expect(document.querySelector('[data-session-locked]')).toBeNull();
  });
});

/**
 * **接管失败之后还得能再按。**
 *
 * 按钮按下去就 `setBusy(true)`，而复位只靠"提示收走 → 组件卸载"。接管**成功**时
 * 确实如此；接管**失败**时（`takeoverAndResend` 的 catch 会派一条新的非空 error）
 * Alert 保持挂载、按钮在元素树同一位置，React 保留 state——`busy` 永远为真，
 * 用户再也点不动它。而同一批改动刚让这条路更容易撞上：接管一个不存在的会话
 * 现在会抛 `SESSION_NOT_FOUND`。
 */
describe('接管失败之后', () => {
  it('按钮还能再按一次', async () => {
    const user = userEvent.setup();
    takeoverFails = true;
    try {
      await sendOnce();
      await user.click(document.querySelector('[data-session-takeover]') as HTMLElement);
      await waitUntil(() => takeovers.length >= 1);

      const button = document.querySelector('[data-session-takeover]') as HTMLElement | null;
      expect(button).not.toBeNull();
      expect(button?.hasAttribute('disabled')).toBe(false);
    } finally {
      takeoverFails = false;
    }
  }, 20_000);
});

describe('别的失败不摆接管按钮', () => {
  it('普通错误只说话，不给一个会抢锁的按钮', async () => {
    const user = userEvent.setup();
    const host = createFakeHost();
    const original = host.call.bind(host);
    host.call = async (method, params) => {
      if (method === 'workspace.list') {
        return [{ id: 'main', name: 'main' }] as never;
      }
      if (method === 'session.submit') {
        throw new RpcError(-32000, '模型档案 p9 不存在。', { code: 'MODEL_NOT_FOUND' });
      }
      return original(method, params);
    };
    render(<App bridge={host} initial={{ ...initialState() }} />);
    await waitUntil(() => document.querySelector('[data-composer-input]') !== null);

    await user.click(document.querySelector('[data-composer-input]') as HTMLElement);
    await user.keyboard('在吗');
    await user.keyboard('{Meta>}{Enter}{/Meta}');
    await waitUntil(() => document.querySelector('[data-submit-error]') !== null);

    expect(document.querySelector('[data-session-takeover]')).toBeNull();
    expect(document.body.textContent).toContain('模型档案 p9 不存在');
  });
});
