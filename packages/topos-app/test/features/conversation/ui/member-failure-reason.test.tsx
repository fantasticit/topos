/**
 * **成员跑砸了，屏幕上要看得出为什么。**
 *
 * 这是子代理那一路（`subagent-failure-reason.test.tsx`）**一模一样的两个洞的另一半**，
 * 而且很可能才是用户截图上那张卡：名字 `data-analyst`、状态红着「失败」、正文一个字
 * 都没有。`data-analyst` 既是团队里的成员名也是专家标识——`TeamBoard.tsx` 的
 * `roleAsideOf` 正是为这张截图加的去重。
 *
 * ## 三层里丢在哪一层，怎么证的
 *
 * `@topos/plugin-team` 的 `test/member-failure-reason.test.ts` 跑一次**真的跑砸的
 * 成员**，逐字录下产线发出的三帧——
 *
 * ```
 * { type:'member.started', member:'撰稿', workItemId, expert:'writer', task }
 * { type:'member.status',  member:'撰稿', workItemId, status:'failed', reason:'成员以 max_turns 收场' }
 * { type:'member.report',  member:'撰稿', workItemId, status:'failed', summary:'' }
 * ```
 *
 * 原因**早就在事件里**（协议 `member.status.reason`，`protocol/member.ts` 写着理由与
 * `SubagentStatusEvent.reason` 一字不差），线上编解码原样透传。丢它的是**投影**——
 * `transcript-member.ts` 从头到尾没读过 `event.reason`。修在 app，不在 core、不在插件。
 *
 * 第二个洞同样照搬：`report` 帧的 `summary` 必填，跑砸时就是空串，而投影原来写的是
 * `stringOf(event.summary) ?? base.preview`——空串也是字符串，于是 `started` 帧带来的
 * 任务正文当场被抹平，那张卡就此整个空掉。**两个洞各修各的**，只修一个仍然是空卡。
 *
 * ## 成员这一路与子代理不同的那一条
 *
 * 子代理卡要额外改 `defaultOpenOf`（有原因必然 `frozen`，会被折叠藏起来）。**成员卡
 * 不需要**：黑板卡按设计根本不折叠（`TeamBoard.tsx`「## 不折叠」——名册就是"谁在替我
 * 干活"，收起来等于把这张卡唯一的用处收掉）。下面那条"不点任何东西就看得见"因此是
 * 直接断言，不是断言展开状态。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import {
  memberReportEvent,
  memberStartedEvent,
  memberStatusEvent,
  type MemberEvent,
} from '@topos/core/protocol';

import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import {
  type GuiRow,
  type TranscriptState,
} from '@/features/conversation/model/transcript/transcript-types.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';

afterEach(() => {
  cleanup();
});

const MEMBER = '撰稿';
const WORK_ITEM_ID = 'w-撰稿';
const EXPERT = 'writer';
const TASK = '把上季度的转化率拆到渠道\n\n按渠道分组，给出前三名';
/** 逐字取自插件那一侧的真实实录，见文件头。 */
const REASON = '成员以 max_turns 收场';

const IDLE = { sessionId: 's', workspaceId: 'w', phase: 'idle', pendingRequests: [] } as never;

function frame(seq: number, event: MemberEvent): never {
  return { kind: 'event', v: 1, ts: seq, runId: 'r1', seq, event } as never;
}

function project(...events: readonly MemberEvent[]): TranscriptState {
  return events.reduce(
    (state, event, at) => applyFrame(state, frame(at + 1, event)),
    emptyTranscript(),
  );
}

function memberRow(state: TranscriptState): GuiRow {
  const row = state.rows.find((one) => one.kind === 'member');
  if (row === undefined) {
    throw new Error('投影里没有成员那一行');
  }
  return row;
}

/** 现场那次失败：起来 → 跑砸（带原因）→ 报告（空结论）。 */
function failedRun(): TranscriptState {
  return project(
    memberStartedEvent({ member: MEMBER, workItemId: WORK_ITEM_ID, expert: EXPERT, task: TASK }),
    memberStatusEvent({
      member: MEMBER,
      workItemId: WORK_ITEM_ID,
      status: 'failed',
      reason: REASON,
    }),
    memberStatusEvent({ member: MEMBER, workItemId: WORK_ITEM_ID, status: 'failed' }),
    memberReportEvent({ member: MEMBER, workItemId: WORK_ITEM_ID, status: 'failed', summary: '' }),
  );
}

/** 画整条转录：成员行走的是 `TeamBoard`，不是过程卡——这条链必须真的走一遍。 */
function paint(state: TranscriptState): HTMLElement {
  const { container } = render(<TranscriptPane transcript={state} session={IDLE} />);
  const card = container.querySelector<HTMLElement>(`[data-member-name="${MEMBER}"]`);
  if (card === null) {
    throw new Error('名册上没有这一位');
  }
  return card;
}

describe('跑砸的成员：原因走得到屏幕上', () => {
  it('投影留住了收场原因，一个字不改地留住', () => {
    expect(memberRow(failedRun()).reason).toBe(REASON);
  });

  it('那句原因真的在名册卡上——黑板卡不折叠，不必点任何东西', () => {
    const card = paint(failedRun());

    /*
     * 断的是**那段原因文本到得了这一层**，不是它被排成什么样：措辞归运行时，
     * 版式归 CSS。两者都不该被冻进用例。
     */
    expect(card.querySelector('[data-member-reason]')?.textContent).toBe(REASON);
  });

  it('空结论不许把任务正文抹掉——那是它在干什么唯一的痕迹', () => {
    expect(memberRow(failedRun()).preview).toBe(TASK);
  });

  it('后到的状态帧没带原因时，不许把已经收到的那句抹掉', () => {
    /*
     * 续传时同一位成员的状态帧会重发，而**协议里 `reason` 是可选的**：不写就是
     * 「这一帧没有可说的」，不是「原因没了」。抹掉的话，屏幕上那句话会在一次重连
     * 之后凭空消失，且没有任何一处会报错。
     */
    expect(memberRow(failedRun()).reason).toBe(REASON);
  });

  it('顺利收场的那一位不摆原因块', () => {
    const done = project(
      memberStartedEvent({ member: MEMBER, workItemId: WORK_ITEM_ID, expert: EXPERT, task: TASK }),
      memberStatusEvent({ member: MEMBER, workItemId: WORK_ITEM_ID, status: 'completed' }),
      memberReportEvent({
        member: MEMBER,
        workItemId: WORK_ITEM_ID,
        status: 'completed',
        summary: '渠道 A 占七成',
      }),
    );
    const card = paint(done);

    expect(memberRow(done).reason).toBeUndefined();
    expect(card.querySelector('[data-member-reason]')).toBeNull();
  });
});

describe('成员这一路："这次没有原因"与"原因是一句空话"也不是同一件事', () => {
  it('帧里没写这个键：行上没有这个字段，卡上也没有这个属性', () => {
    const state = project(
      memberStatusEvent({ member: MEMBER, workItemId: WORK_ITEM_ID, status: 'failed' }),
    );

    expect(Object.hasOwn(memberRow(state), 'reason')).toBe(false);
    expect(paint(state).hasAttribute('data-fail-reason')).toBe(false);
  });

  it('帧里写了这个键但内容是空串：行上留着空串，卡上那个属性在、值是空的', () => {
    const state = project(
      memberStatusEvent({ member: MEMBER, workItemId: WORK_ITEM_ID, status: 'failed', reason: '' }),
    );

    expect(memberRow(state).reason).toBe('');
    expect(paint(state).getAttribute('data-fail-reason')).toBe('');
  });
});
