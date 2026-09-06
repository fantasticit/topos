/**
 * **还在跑的那位，边框上有一条彩带绕着走。**
 *
 * ## 为什么这条动效值得一个用例
 *
 * 它不是装饰：一屏名册里「谁还在干活」此前只靠左边那条 2px 色带说，而那条带子
 * 与「已完成」的灰带只差一个颜色——扫一眼分不出来。彩带是唯一一个**非文字、扫一眼
 * 就到**的运行记号。
 *
 * **不是唯一的状态记号**，这一条别说过头：话题徽标按状态分档、徽标里的字也不一样
 * （「运行中」/「已完成」/「失败」）。彩带解决的是"没人逐张去读徽标"。
 *
 * ## 判据落在结构上，不落在 CSS
 *
 * 动画本身（多快、走哪个方向、光带多长）住在样式里，jsdom 读不到，也不该由用例
 * 去钉——那是设计可以改的东西。这里钉的是**它出现的条件**：只有 `running` 那张卡
 * 才挂这条带子，其余状态一张都不挂。挂错了的后果是用户以为一个已经收尾的成员
 * 还在跑。
 *
 * ## 那条静态左色带已经撤掉了
 *
 * 它当初留着的理由是「`prefers-reduced-motion` 下动画被关掉，那时'在跑'这个事实
 * 只由动画表达，会随动画一起消失」。**这个理由不成立**：那一档只停动画、从不撤
 * 彩带（`team-board.module.css` 末尾那段），带子仍在。留着它的实际效果是左侧叠出
 * 两条并排的带子——彩带画在边框内沿，那条 2px 画在外面。
 *
 * **状态标记本身不在这份文件里钉**：`data-member-status` 由 `team-board-card.test.ts`
 * 连同三档状态一起守着，在这里再断言一遍杀不掉任何它杀不掉的变异（实测：删掉
 * `TeamBoard.tsx` 那个属性，红的是那份文件里的两条）。这份文件独占的判据只有两条
 * ——彩带挂在谁身上、以及它对读屏隐藏。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { emptyTranscript } from '@/features/conversation/model/transcript/transcript-model.js';
import {
  type GuiRow,
  type TranscriptState,
} from '@/features/conversation/model/transcript/transcript-types.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';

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
});
