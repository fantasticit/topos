/**
 * 成员收尾时封存的历史卡（C8-6）：收尾才封、只封一次；描述符过得了平台封存校验、与实时卡同键；
 * 导轨与结论遵守封存上限，截了就注明。
 */
import { describe, expect, it } from 'vitest';

import type { AgentEvent } from '@topos/core';
import { DISPLAY_STEPS_LIMIT, extensionDisplayOf, uiPresentationOf } from '@topos/core/protocol';

import { memberActivityFrameOf } from '@/member-activity.js';
import { memberCardDisplayOf, withMemberCards } from '@/member-card-store.js';
import { memberHistoryDisplayOf, memberHistoryEventOf } from '@/member-history.js';
import type { MemberCardPayload } from '@/protocol/member-cards.js';
import {
  memberFrameOf,
  memberReportEvent,
  memberStartedEvent,
  memberStatusEvent,
} from '@/protocol/member-frames.js';

let sequence = 0;

const CARD: MemberCardPayload = {
  id: '复核::wi-1',
  member: '复核',
  expert: 'reviewer',
  workItemId: 'wi-1',
  task: '通过',
  workTitle: '审改动',
  status: 'completed',
  trail: [
    { kind: 'text', id: 'm1', text: '先读改动面。' },
    { kind: 'tool', id: 't1', frames: [{ type: 'tool.started', callId: 't1', name: 'Bash' }] },
  ],
};

describe('什么时候封', () => {
  it('跑着不封；终态与报告同一拍到达时只封一次、取最后那份；同一张卡不封第二次', async () => {
    sequence += 1;
    const sealed: MemberCardPayload[] = [];
    const emit = withMemberCards(
      (_event: AgentEvent) => undefined,
      `history-${String(sequence)}`,
      undefined,
      (card) => sealed.push(card),
    );
    emit(
      memberFrameOf(
        memberStartedEvent({
          member: '复核',
          workItemId: 'wi-1',
          expert: 'reviewer',
          task: '审改动',
        }),
      ),
    );
    emit(
      memberActivityFrameOf({
        member: '复核',
        workItemId: 'wi-1',
        entry: { kind: 'status', text: '读完 README', level: 'info' },
      }),
    );
    await Promise.resolve();
    expect(sealed).toHaveLength(0);

    emit(
      memberFrameOf(memberStatusEvent({ member: '复核', workItemId: 'wi-1', status: 'completed' })),
    );
    emit(
      memberFrameOf(
        memberReportEvent({
          member: '复核',
          workItemId: 'wi-1',
          status: 'completed',
          summary: '通过',
        }),
      ),
    );
    await Promise.resolve();
    emit(
      memberFrameOf(
        memberReportEvent({
          member: '复核',
          workItemId: 'wi-1',
          status: 'completed',
          summary: '又一份',
        }),
      ),
    );
    await Promise.resolve();

    expect(sealed).toHaveLength(1);
    expect(sealed[0]).toMatchObject({ status: 'completed', task: '通过' });
    expect(sealed[0]?.trail).toHaveLength(1);
  });
});

describe('封的是什么', () => {
  it('描述符过得了平台封存校验、与实时卡同键同归并键、带导轨块；事件不进模型', () => {
    const event = memberHistoryEventOf(CARD, 1);
    const sealed = uiPresentationOf(event.uiPresentation);
    const display = memberHistoryDisplayOf(CARD);

    expect(sealed?.kind).toBe('descriptor');
    expect(extensionDisplayOf(display)).toEqual(display);
    expect(display.key).toBe(memberCardDisplayOf(CARD).key);
    expect(display.correlation).toEqual({ key: 'wi-1' });
    expect(display).not.toHaveProperty('instance');
    expect(display).not.toHaveProperty('activity');
    expect(display.surface).toBe('card');
    expect(display.blocks?.map((block) => block.kind)).toEqual(['steps', 'text']);
    expect(event.modelProjection).toEqual({ version: 1, kind: 'none' });
  });

  it('步骤超限只留最近的、说出截掉几步（连同实时阶段已丢掉的）；过长的结论截断并注明', () => {
    const many = Array.from({ length: DISPLAY_STEPS_LIMIT + 7 }, (_, index) => ({
      kind: 'text' as const,
      id: `m${String(index)}`,
      text: `第 ${String(index)} 段`,
    }));
    const display = memberHistoryDisplayOf({
      ...CARD,
      trail: many,
      trailOmitted: 5,
      task: '结'.repeat(9_000),
    });
    const steps = display.blocks?.find((block) => block.kind === 'steps');
    const conclusion = display.blocks?.find((block) => block.kind === 'text');

    expect(steps).toMatchObject({ omitted: 12 });
    expect(steps?.kind === 'steps' ? steps.steps : []).toHaveLength(DISPLAY_STEPS_LIMIT);
    expect(conclusion?.kind === 'text' ? conclusion.text.length : 0).toBeLessThanOrEqual(4_000);
    expect(
      conclusion?.kind === 'text' ? conclusion.text.endsWith('完整结论见团队黑板。）') : false,
    ).toBe(true);
    expect(extensionDisplayOf(display)).toEqual(display);
  });
});
