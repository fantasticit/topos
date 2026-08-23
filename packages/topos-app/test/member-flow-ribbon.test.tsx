/**
 * **还在跑的那位，边框上有一条彩带绕着走。**
 *
 * ## 为什么这条动效值得一个用例
 *
 * 它不是装饰：一屏名册里「谁还在干活」此前只靠左边那条 2px 色带说，而那条带子
 * 与「已完成」的灰带只差一个颜色——扫一眼分不出来。绕圈的彩带是唯一一眼看得见
 * 的"这里还在动"。
 *
 * ## 判据落在结构上，不落在 CSS
 *
 * 动画本身（多快、走哪个方向、光带多长）住在样式里，jsdom 读不到，也不该由用例
 * 去钉——那是设计可以改的东西。这里钉的是**它出现的条件**：只有 `running` 那张卡
 * 才挂这条带子，其余状态一张都不挂。挂错了的后果是用户以为一个已经收尾的成员
 * 还在跑。
 *
 * ## 静态色带不许被它取代
 *
 * `prefers-reduced-motion` 下动画会被关掉（`team-board.module.css` 里有那一档）。
 * 那时若"在跑"这个事实只由动画表达，它就随动画一起消失了。所以左边那条色带留着
 * ——彩带是增强，不是唯一信源。这条同样钉住。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { TranscriptPane } from '@/AppTranscript.js';
import { emptyTranscript, type GuiRow, type TranscriptState } from '@/transcript-model.js';

afterEach(cleanup);

const IDLE = { sessionId: 's', workspaceId: 'w', phase: 'idle', pendingRequests: [] } as never;

function memberRow(name: string, status: string): GuiRow {
  return {
    id: `member-${name}`,
    kind: 'member',
    seq: 1,
    frozen: status !== 'running',
    name,
    preview: '在做的事',
    status,
    expert: 'researcher',
  } as GuiRow;
}

function board(rows: readonly GuiRow[]): TranscriptState {
  return { ...emptyTranscript(), rows: [...rows] };
}

function cardOf(name: string): Element | null {
  return document.querySelector(`[data-member-name="${name}"]`);
}

describe('运行中的成员卡带一条流转的彩带', () => {
  it('只有 running 那张挂彩带', () => {
    render(
      <TranscriptPane
        transcript={board([
          memberRow('跑着的', 'running'),
          memberRow('完事的', 'completed'),
          memberRow('砸了的', 'failed'),
        ])}
        session={IDLE}
      />,
    );

    expect(cardOf('跑着的')?.querySelector('[data-member-flow]')).not.toBeNull();
    expect(cardOf('完事的')?.querySelector('[data-member-flow]')).toBeNull();
    expect(cardOf('砸了的')?.querySelector('[data-member-flow]')).toBeNull();
  });

  /**
   * **它是装饰，不该被读屏念出来。** 名字与状态那两格已经说清了这张卡的一切，
   * 再念一遍一个 svg 只是噪音。
   */
  it('彩带对读屏隐藏', () => {
    render(<TranscriptPane transcript={board([memberRow('跑着的', 'running')])} session={IDLE} />);

    expect(cardOf('跑着的')?.querySelector('[data-member-flow]')?.getAttribute('aria-hidden')).toBe(
      'true',
    );
  });

  /**
   * **静态色带仍在**：`data-member-status` 是样式挂色带的判据，也是
   * `prefers-reduced-motion` 关掉动画之后"这里还在跑"唯一剩下的信源。
   */
  it('running 那张仍带着状态标记，动画不是唯一信源', () => {
    render(<TranscriptPane transcript={board([memberRow('跑着的', 'running')])} session={IDLE} />);

    expect(cardOf('跑着的')?.getAttribute('data-member-status')).toBe('running');
  });
});
