/**
 * **发不出去要说出来，而且要说在用户看得见的地方。**
 *
 * 会话被另一端握着时，宿主抛 `SESSION_LOCKED`（`session-lock.ts`）。界面这边
 * `submitTurn` 的失败确实被接住并写进了 `lastError`——但那句话渲染在**滚动区的
 * 最顶上**。长对话里用户在底部，它在屏幕之外：发出去，什么都没发生。
 *
 * 判据是**看得见**，不是"状态里有值"：一个滚不到的位置等于没有。
 */
import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';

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

/** 让 `session.submit` 以"被别端占用"收场，其余照旧。 */
function lockedHost(): FakeHost {
  const host = createFakeHost();
  const original = host.call.bind(host);
  host.call = async (method, params) => {
    if (method === 'workspace.list') {
      return [{ id: 'main', name: 'main' }] as never;
    }
    if (method === 'session.submit') {
      throw new Error('会话 s1 正被 desktop-host pid=4321 占用。');
    }
    return original(method, params);
  };
  return host;
}

describe('发不出去的时候', () => {
  it('把宿主那句话摆出来——不是一片寂静', async () => {
    const user = userEvent.setup();
    render(<App bridge={lockedHost()} initial={{ ...initialState() }} />);
    await waitUntil(() => document.querySelector('[data-composer-input]') !== null);

    await user.click(document.querySelector('[data-composer-input]') as HTMLElement);
    await user.keyboard('在吗');
    await user.keyboard('{Meta>}{Enter}{/Meta}');

    await waitUntil(() => document.body.textContent?.includes('占用') === true);
    expect(document.body.textContent).toContain('pid=4321');
  });

  /**
   * **摆在输入框旁边**，不是滚动区顶上。
   *
   * 用户刚按下回车，眼睛在输入框上；而长对话里滚动区顶部在屏幕之外。
   * 判据落在"它和输入框在同一块里"，那是唯一说得清"看得见"的结构性事实。
   */
  it('摆在用户刚刚动作的那个位置', async () => {
    const user = userEvent.setup();
    render(<App bridge={lockedHost()} initial={{ ...initialState() }} />);
    await waitUntil(() => document.querySelector('[data-composer-input]') !== null);

    await user.click(document.querySelector('[data-composer-input]') as HTMLElement);
    await user.keyboard('在吗');
    await user.keyboard('{Meta>}{Enter}{/Meta}');
    await waitUntil(() => document.querySelector('[data-submit-error]') !== null);

    const shown = document.querySelector('[data-submit-error]');
    expect(shown?.textContent).toContain('占用');
    // 和输入框同属一块（`data-composer-dock`）：滚到哪儿它都跟着。
    expect(document.querySelector('[data-composer-dock]')?.contains(shown ?? null)).toBe(true);
  });
});
