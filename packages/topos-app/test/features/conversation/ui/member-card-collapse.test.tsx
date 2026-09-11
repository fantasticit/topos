/**
 * **转录里的成员卡收得起来。**
 *
 * 一位成员写回来的是一整份结论（`MarkdownBody`），一队人就是几份并排。读完之后它们
 * 仍然占着整屏，用户要往回翻自己刚才那句话得滚过好几屏——而这几张卡此刻的信息量只剩
 * 抬头那一行（谁、用谁的本事、什么状态）。
 *
 * 判据落在**结构**上：折叠之后抬头还在、正文与失败原因不在；再点一次全回来。
 * 一条文案、一条样式都不断（`topos/no-presentation-assertion`）。
 */
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { type TranscriptState } from '@/features/conversation/model/transcript/transcript-types.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';
import type { ServerFrame } from '@topos/core/protocol';

afterEach(cleanup);

const IDLE = { sessionId: 's', workspaceId: 'w', phase: 'idle', pendingRequests: [] } as never;

function event(seq: number, body: Record<string, unknown>): ServerFrame {
  return { v: 1, runId: 'r1', seq, ts: seq, kind: 'event', event: body } as never;
}

/**
 * 一位收了场的成员：抬头、领的活、结论都有。
 *
 * **结论走 `member.report`**，不是拿起手帧那段任务正文冒充：自 D12 起任务原文是证据层
 * （一行标题 + 点开的原文），只领了活还没交结论的那一档卡上本来就没有正文
 * （`TeamMemberCard.tsx` 的 `bodyOf`）——拿它当"展开着"的判据会判错。
 */
function settled(): TranscriptState {
  return [
    event(1, {
      type: 'member.started',
      member: '阿岚',
      workItemId: 'wi-1',
      expert: 'researcher',
      task: '把协议闸门核一遍',
    }),
    event(2, {
      type: 'member.report',
      member: '阿岚',
      workItemId: 'wi-1',
      status: 'completed',
      summary: '## 结论\n\n协议闸门核过了。',
    }),
  ].reduce(applyFrame, emptyTranscript());
}

function cardOf(container: HTMLElement): Element | null {
  return container.querySelector('[data-member-name="阿岚"]');
}

function toggle(container: HTMLElement): void {
  fireEvent.click(cardOf(container)?.querySelector('[data-member-toggle]') as HTMLElement);
}

describe('成员卡的折叠', () => {
  it('缺省是展开的——收起来是用户的动作，不是替他做的决定', () => {
    const { container } = render(<TranscriptPane transcript={settled()} session={IDLE} />);

    expect(cardOf(container)?.getAttribute('data-member-collapsed')).toBe('false');
    expect(cardOf(container)?.querySelector('[data-member-details]')).not.toBeNull();
    expect(cardOf(container)?.querySelector('[data-member-body]')).not.toBeNull();
  });

  it('折叠之后只剩抬头那一行', () => {
    const { container } = render(<TranscriptPane transcript={settled()} session={IDLE} />);

    toggle(container);

    expect(cardOf(container)?.getAttribute('data-member-collapsed')).toBe('true');
    /*
     * **判据是"下半截在不在"，不是"正文在不在"。** 一位只领了活、还没交结论的成员
     * 本来就没有正文（D12 之后任务原文进了证据层），拿正文当判据会把那样的卡判成
     * 折叠着——而它其实是展开的。
     */
    expect(cardOf(container)?.querySelector('[data-member-details]')).toBeNull();
    expect(cardOf(container)?.querySelector('[data-member-body]')).toBeNull();
    // 抬头是折叠之后唯一还答得出"这是谁、他怎么样了"的地方，收不得。
    expect(cardOf(container)?.querySelector('[data-member-meta]')).not.toBeNull();
    expect(cardOf(container)?.querySelector('[data-member-toggle]')).not.toBeNull();
  });

  it('再点一次全回来——折叠不是删掉', () => {
    const { container } = render(<TranscriptPane transcript={settled()} session={IDLE} />);

    toggle(container);
    toggle(container);

    expect(cardOf(container)?.getAttribute('data-member-collapsed')).toBe('false');
    expect(cardOf(container)?.querySelector('[data-member-details]')).not.toBeNull();
    expect(cardOf(container)?.querySelector('[data-member-body]')).not.toBeNull();
  });

  /**
   * **失败原因跟着正文一起收。** 它与结论是同一类东西——"这一位到底怎么了"，
   * 而抬头那一行的状态词已经说了"失败"。留它在折叠态里，等于折叠只折了一半。
   */
  it('失败那一档折叠后连原因一起收起', () => {
    const failed = [
      event(1, {
        type: 'member.started',
        member: '阿岚',
        workItemId: 'wi-1',
        expert: 'researcher',
        task: '',
      }),
      event(2, {
        type: 'member.status',
        member: '阿岚',
        workItemId: 'wi-1',
        status: 'failed',
        reason: '端点连不上',
      }),
    ].reduce(applyFrame, emptyTranscript());
    const { container } = render(<TranscriptPane transcript={failed} session={IDLE} />);
    expect(cardOf(container)?.querySelector('[data-member-reason]')).not.toBeNull();

    toggle(container);

    expect(cardOf(container)?.querySelector('[data-member-reason]')).toBeNull();
    // 但"它失败了"这件事不许跟着一起消失——那是抬头那一行的职责。
    expect(cardOf(container)?.getAttribute('data-member-status')).toBe('failed');
  });
});
