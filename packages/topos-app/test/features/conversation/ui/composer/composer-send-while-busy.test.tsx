/**
 * **正在跑的时候，手上有草稿就发得出去**——那一句进队列。
 *
 * ## 这条与 `composer-busy.test.tsx` 不冲突
 *
 * 那一份守的是**输入框空着**时的圆钮：仍然是停止钮、点下去仍然走中断。
 * `run-phase.ts` 当年那段论证的两条顾虑落在的正是那一档——
 *
 *  1. 圆钮从转圈变回箭头，用户会以为"任务做完了"；
 *  2. 那一刻按下去只会**静默**排进队列，用户以为自己在回答问题。
 *
 * 手上有草稿时两条都不成立：屏幕上有字，没人会把它读成"任务做完了"；而排进去这件事
 * 现在有排队条说得出口，静默那一半已经不存在。所以这是把那条裁决**收窄到它真正
 * 管的那一档**，不是推翻它。
 */
import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { AppComposer } from '@/features/conversation/ui/composer/AppComposer.js';

afterEach(cleanup);

function sendButton(): HTMLButtonElement | null {
  return document.querySelector('[data-composer-send]');
}

function renderBusyComposer(sent: unknown[], stopped: number[]) {
  return render(
    <AppComposer
      workspaceId="w"
      sandboxMode="workspace-write"
      placement="transcript"
      dispatch={() => undefined}
      busy
      onStop={() => stopped.push(1)}
      onSend={(payload) => sent.push(payload)}
    />,
  );
}

describe('在跑的时候手上有草稿', () => {
  it('圆钮是发送钮而不是停止钮', async () => {
    const user = userEvent.setup();
    renderBusyComposer([], []);

    // 空着的时候仍是停止——那一档由 `composer-busy.test.tsx` 守着，这里只取个对照。
    expect(sendButton()?.getAttribute('data-composer-send')).toBe('stop');

    await user.click(document.querySelector('[data-composer] [contenteditable]')!);
    await user.keyboard('再顺手改一处');

    expect(sendButton()?.getAttribute('data-composer-send')).toBe('send');
  });

  it('点圆钮把这一句发出去，不中断当前那一轮', async () => {
    const user = userEvent.setup();
    const sent: unknown[] = [];
    const stopped: number[] = [];
    renderBusyComposer(sent, stopped);

    await user.click(document.querySelector('[data-composer] [contenteditable]')!);
    await user.keyboard('再顺手改一处');
    await user.click(sendButton()!);

    expect([sent.length, stopped.length]).toEqual([1, 0]);
  });

  /**
   * **有草稿时仍然停得下来。**
   *
   * 圆钮此刻是发送钮，用户若想停掉正在跑的那一轮，只剩「先把自己写的字全删干净」这
   * 一条路——`user-facing-copy.md` 的判据（读完知不知道下一步该做什么）在那里失效。
   * `Esc` 因此是有草稿时的停止入口。
   *
   * **它还没有被宣告出去**：圆钮此刻画的是发送，把 `Escape` 挂进它的
   * `aria-keyshortcuts` 会说成「发送的快捷键是 Esc」。这一格留在已知口子里。
   */
  it('Esc 停掉当前那一轮，草稿一个字都不动', async () => {
    const user = userEvent.setup();
    const sent: unknown[] = [];
    const stopped: number[] = [];
    renderBusyComposer(sent, stopped);

    await user.click(document.querySelector('[data-composer] [contenteditable]')!);
    await user.keyboard('再顺手改一处');
    await user.keyboard('{Escape}');

    // 停了，但没发；草稿还在（圆钮仍是发送钮）。
    expect([stopped.length, sent.length, sendButton()?.getAttribute('data-composer-send')]).toEqual(
      [1, 0, 'send'],
    );
  });

  it('发完就清空——那一句已经交出去了，留在框里会被再发一遍', async () => {
    const user = userEvent.setup();
    const sent: unknown[] = [];
    renderBusyComposer(sent, []);

    await user.click(document.querySelector('[data-composer] [contenteditable]')!);
    await user.keyboard('再顺手改一处');
    await user.click(sendButton()!);

    expect(sendButton()?.getAttribute('data-composer-send')).toBe('stop');
  });
});
