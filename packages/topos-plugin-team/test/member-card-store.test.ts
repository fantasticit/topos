/**
 * 成员四帧 → 成员卡快照（硬切 C6-6，design §23.22；用例自 App `transcript-member.test.ts` 迁入，
 * 判据从「转录行」换成「本插件发出的整张卡」）。
 */
import { describe, expect, it } from 'vitest';

import type { AgentEvent } from '@topos/core';
import { seededIdentityOf } from '@topos/ui/shared/lib/agent-identity.js';

import { memberActivityFrameOf } from '@/member-activity.js';
import { memberCardBookOf, memberCardDisplayOf, withMemberCards } from '@/member-card-store.js';
import {
  MEMBER_CARD_EVENT,
  MEMBER_CARDS_SURFACE,
  type MemberCardPayload,
} from '@/protocol/member-cards.js';
import {
  memberFrameOf,
  memberProgressEvent,
  memberReportEvent,
  memberStartedEvent,
  memberStatusEvent,
} from '@/protocol/member-frames.js';

let sequence = 0;

function book() {
  sequence += 1;
  return memberCardBookOf(`session-${String(sequence)}`);
}

const started = (over: Partial<Parameters<typeof memberStartedEvent>[0]> = {}) =>
  memberFrameOf(
    memberStartedEvent({
      member: '阿岚',
      workItemId: 'wi-1',
      expert: 'researcher',
      task: '把协议闸门核一遍\n逐条列出',
      ...over,
    }),
  );

describe('成员卡的折叠', () => {
  it('成员名与专家都留；同一位成员在两项工作上是两张卡', () => {
    const cards = book();
    const first = cards.apply(started());
    const second = cards.apply(started({ workItemId: 'wi-2' }));

    expect(first).toMatchObject({ member: '阿岚', expert: 'researcher', status: 'running' });
    expect(first?.id).not.toBe(second?.id);
    expect(cards.workItems()).toEqual(new Set(['wi-1', 'wi-2']));
  });

  it('开始帧记下实际运行环境与派活原文；报告把任务换成结论、带上终态与定位符', () => {
    const cards = book();
    cards.apply(started({ execution: { kind: 'local-cli', provider: 'codex' } }));
    const reported = cards.apply(
      memberFrameOf(
        memberReportEvent({
          member: '阿岚',
          workItemId: 'wi-1',
          status: 'completed',
          summary: '**三处**',
          locator: 'board:7',
        }),
      ),
    );

    expect(reported).toMatchObject({
      task: '**三处**',
      workTitle: '把协议闸门核一遍\n逐条列出',
      status: 'completed',
      locator: 'board:7',
      execution: { kind: 'local-cli', provider: 'codex' },
    });
  });

  it('先收到终态、后收到开始（断线续传）：终态、结论与专家名都不被反向抹掉，标题照样补上', () => {
    const cards = book();
    cards.apply(
      memberFrameOf(
        memberReportEvent({
          member: '阿岚',
          workItemId: 'wi-1',
          status: 'failed',
          summary: '结论',
        }),
      ),
    );
    const late = cards.apply(started());

    expect(late).toMatchObject({
      status: 'failed',
      task: '结论',
      expert: 'researcher',
      workTitle: '把协议闸门核一遍\n逐条列出',
    });
  });

  it('空结论不是结论：跑砸时任务正文留着；原因空串与缺席分得开', () => {
    const cards = book();
    cards.apply(started());
    cards.apply(
      memberFrameOf(
        memberStatusEvent({ member: '阿岚', workItemId: 'wi-1', status: 'failed', reason: '' }),
      ),
    );
    const failed = cards.apply(
      memberFrameOf(
        memberReportEvent({ member: '阿岚', workItemId: 'wi-1', status: 'failed', summary: '' }),
      ),
    );

    expect(failed?.task).toBe('把协议闸门核一遍\n逐条列出');
    expect(failed).toHaveProperty('reason', '');
  });

  it('跑着时进度写进正文；收场之后迟到的进度不覆盖结论，进度也不改状态', () => {
    const cards = book();
    cards.apply(started());
    expect(
      cards.apply(
        memberFrameOf(memberProgressEvent({ member: '阿岚', workItemId: 'wi-1', note: '在读' })),
      )?.task,
    ).toBe('在读');
    cards.apply(
      memberFrameOf(memberStatusEvent({ member: '阿岚', workItemId: 'wi-1', status: 'failed' })),
    );
    const late = cards.apply(
      memberFrameOf(memberProgressEvent({ member: '阿岚', workItemId: 'wi-1', note: '迟到' })),
    );

    expect(late).toMatchObject({ status: 'failed', task: '在读' });
  });

  it('不是成员帧的事件不动任何一张卡', () => {
    expect(
      book().apply({ type: 'message.delta', channel: 'answer', text: 'x' } as AgentEvent),
    ).toBe(undefined);
  });
});

describe('成员卡帧', () => {
  it('成员帧照发，随后发一张带实例的整卡；团队名进卡', () => {
    sequence += 1;
    const out: AgentEvent[] = [];
    const emit = withMemberCards(
      (event) => out.push(event),
      `session-${String(sequence)}`,
      '质量小队',
    );
    emit(started());

    expect(out.map((event) => (event as { unknownType?: string }).unknownType)).toEqual([
      expect.stringContaining('member-started'),
      MEMBER_CARD_EVENT,
    ]);
    const display = (out[1] as { payload: { display: Record<string, unknown> } }).payload.display;
    expect(display).toMatchObject({
      title: '阿岚',
      key: '阿岚::wi-1',
      correlation: { key: 'wi-1' },
      status: 'running',
      activity: { status: 'running', waitingLabel: '等待成员' },
      instance: { surface: MEMBER_CARDS_SURFACE, payload: { team: '质量小队', member: '阿岚' } },
    });
  });

  it('简要卡说得出原因与结论（原因在前），终态即离开活动面板', () => {
    const display = memberCardDisplayOf({
      id: 'k',
      member: '复核',
      expert: 'reviewer',
      workItemId: 'wi',
      task: '结论',
      workTitle: '定位根因',
      status: 'failed',
      reason: 'Codex 退出',
    });

    expect(display.blocks).toEqual([
      { kind: 'text', text: 'Codex 退出', format: 'callout' },
      { kind: 'text', text: '结论', format: 'markdown' },
    ]);
    expect(display).toMatchObject({ status: 'failed', state: '失败', summary: '定位根因' });
  });

  /*
   * 平台按身份章算的那张脸（简要卡、活动面板）与成员卡自己画的那张必须是同一张：色调按成员名、
   * 图标按专家。只给一颗专家种子的话，同专家的两位在面板上会撞成同一种颜色。
   */
  it('身份章与成员卡同一条身份规则：平台算出来的就是成员卡上那张脸', () => {
    const card = {
      id: 'k',
      member: '复核',
      expert: 'reviewer',
      workItemId: 'wi',
      task: '',
      status: 'running',
    };
    const avatar = memberCardDisplayOf(card).avatar;

    expect(seededIdentityOf(avatar?.seed ?? '', avatar?.iconSeed)).toEqual(
      seededIdentityOf('复核', 'reviewer'),
    );
  });
});

describe('执行导轨（执行导轨 B1）：外部运行时交回的过程并进卡里', () => {
  const activity = (
    entry: Parameters<typeof memberActivityFrameOf>[0]['entry'],
    workItemId = 'wi-1',
  ) => memberActivityFrameOf({ member: '阿岚', workItemId, entry });

  it('过程条目只并进卡、不作为原始帧往下传；段落按标识合并，工具按标识更新状态', () => {
    sequence += 1;
    const out: AgentEvent[] = [];
    const emit = withMemberCards((event) => out.push(event), `session-${String(sequence)}`);
    emit(started({ execution: { kind: 'local-cli', provider: 'codex' } }));
    emit(activity({ kind: 'text', id: 'm1', text: '先摸清', replace: false, done: false }));
    emit(activity({ kind: 'text', id: 'm1', text: '先摸清那份模型', replace: true, done: true }));
    emit(
      activity({
        kind: 'tool',
        id: 't1',
        frame: {
          type: 'tool.started',
          callId: 't1',
          name: 'Bash',
          kind: 'exec',
          input: { command: 'rg -n x' },
        },
      }),
    );
    emit(
      activity({
        kind: 'tool',
        id: 't1',
        frame: { type: 'tool.finished', callId: 't1', name: 'Bash', kind: 'exec', status: 'ok' },
      }),
    );

    const types = out.map((event) => (event as { unknownType?: string }).unknownType);
    expect(types).not.toContain(memberActivityFrameOf({} as never).unknownType);
    const last = out.at(-1) as {
      payload: { display: { instance: { payload: MemberCardPayload } } };
    };
    expect(last.payload.display.instance.payload.trail).toMatchObject([
      { kind: 'text', id: 'm1', text: '先摸清那份模型' },
      {
        kind: 'tool',
        id: 't1',
        // 卡上存的是这一步的帧（开始、收场各一帧），由界面按与转录同一份折法折成一行。
        frames: [
          expect.objectContaining({ type: 'tool.started', input: { command: 'rg -n x' } }),
          expect.objectContaining({ type: 'tool.finished', status: 'ok' }),
        ],
      },
    ]);
  });

  it('流式段落攒够一截才重发整卡；之后到的成员帧不把导轨冲掉', () => {
    const cards = book();
    cards.apply(started());
    const first = cards.activity({
      member: '阿岚',
      workItemId: 'wi-1',
      entry: { kind: 'text', id: 'm1', text: '开', replace: false, done: false },
    });
    const small = cards.activity({
      member: '阿岚',
      workItemId: 'wi-1',
      entry: { kind: 'text', id: 'm1', text: '头', replace: false, done: false },
    });
    const reported = cards.apply(
      memberFrameOf(
        memberReportEvent({
          member: '阿岚',
          workItemId: 'wi-1',
          status: 'completed',
          summary: '好',
        }),
      ),
    );

    expect(first?.trail).toEqual([{ kind: 'text', id: 'm1', text: '开' }]);
    expect(small).toBeUndefined();
    expect(reported?.trail).toEqual([{ kind: 'text', id: 'm1', text: '开头' }]);
  });

  it('另一项工作上的过程只进那一张卡', () => {
    const cards = book();
    cards.apply(started());
    cards.apply(started({ workItemId: 'wi-2' }));
    const other = cards.activity({
      member: '阿岚',
      workItemId: 'wi-2',
      entry: { kind: 'status', text: '只属于第二项', level: 'info' },
    });
    const first = cards.apply(
      memberFrameOf(memberProgressEvent({ member: '阿岚', workItemId: 'wi-1', note: '进度' })),
    );

    expect(other?.trail).toHaveLength(1);
    expect(first?.trail).toBeUndefined();
  });
});

it('同一张卡补跑时，旧尝试不能再发布或提前封存状态', async () => {
  sequence += 1;
  const session = `session-${String(sequence)}`;
  const attempt = { member: '阿岚', workItemId: 'wi-1' };
  const frames: AgentEvent[] = [];
  const history: MemberCardPayload[] = [];
  const start = () =>
    withMemberCards(
      (event) => frames.push(event),
      session,
      undefined,
      (card) => history.push(card),
      attempt,
    );
  const old = start();
  old(started());
  old(memberFrameOf(memberStatusEvent({ ...attempt, status: 'failed', reason: '缺少结果' })));
  await Promise.resolve();
  const fresh = start();
  fresh(started());
  const count = frames.length;
  old(memberFrameOf(memberStatusEvent({ ...attempt, status: 'interrupted' })));
  expect(frames).toHaveLength(count);
  fresh(memberFrameOf(memberReportEvent({ ...attempt, status: 'completed', summary: '通过' })));
  await Promise.resolve();
  expect(history.map(({ status }) => status)).toEqual(['failed', 'completed']);
  expect(history[1]?.id).toBe(history[0]?.id);
  expect(history[1]?.reason).toBeUndefined();
});

it('卡片快照被逐出后，仍允许在飞尝试封存本次结果', async () => {
  sequence += 1;
  const session = `session-${String(sequence)}`;
  const attempt = { member: '阿岚', workItemId: 'wi-1' };
  const history: MemberCardPayload[] = [];
  const current = withMemberCards(
    () => {},
    session,
    undefined,
    (card) => history.push(card),
    attempt,
  );
  current(started());
  const cards = memberCardBookOf(session);
  for (let index = 0; index < 200; index += 1) {
    cards.apply(started({ workItemId: `later-${String(index)}` }));
  }
  expect(cards.workItems().has(attempt.workItemId)).toBe(false);
  current(memberFrameOf(memberReportEvent({ ...attempt, status: 'completed', summary: '已核对' })));
  await Promise.resolve();
  expect(history).toMatchObject([{ workItemId: attempt.workItemId, status: 'completed' }]);
});
