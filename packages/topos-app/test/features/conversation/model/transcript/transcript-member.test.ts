/**
 * **团队成员跑起来了，转录里就得有它自己的一行。**
 *
 * 成员与插件派出去的那段过程是两回事：后者是一次性的隔离过程（转录里一张通用插件卡），成员是
 * 团里的长期身份、受编排权约束。投影把两者合成同一种行的话，看板就再也分不出"这是谁"——因此
 * 下面每条用例的帧流里**两种都有**：只有一种时，"成员行不是插件卡"这句话在"压根没有插件卡"的
 * 情况下也成立，那是一条假绿。插件卡用中性合成 owner。
 *
 * 判据是行的结构（kind / 成员名 / 专家 / 状态），不是文案。
 */
import { memberWire } from '../../../../fixtures/member-wire.js';
import { describe, expect, it } from 'vitest';

import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { type GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
import type { ServerFrame } from '@topos/core/protocol';
import { pluginEventType } from '@topos/plugin-contract';

import { FIXTURE_OWNER, pluginFrameOf } from '../../../../fixtures/plugin-activity.js';

function event(seq: number, body: Record<string, unknown>): ServerFrame {
  return { v: 2, runId: 'r1', seq, ts: seq, kind: 'event', event: memberWire(body) } as never;
}

/** 一张还在跑的中性插件卡。 */
function pluginCard(seq: number): ServerFrame {
  return pluginFrameOf(seq, pluginEventType(FIXTURE_OWNER, 'card'), {
    title: '合成条目',
    key: 'k1',
    activity: { kindLabel: '合成条目', status: 'running' },
  });
}

function feed(frames: readonly ServerFrame[]): readonly GuiRow[] {
  return frames.reduce(applyFrame, emptyTranscript()).rows;
}

/** 同一批帧里两种执行体都有：少了任何一种，下面的"分得开"就退化成空转。 */
const MIXED: readonly ServerFrame[] = [
  pluginCard(1),
  event(2, {
    type: 'member.started',
    member: '阿岚',
    workItemId: 'wi-9f3c21',
    expert: 'researcher',
    task: '把协议闸门核一遍',
  }),
];

describe('成员事件的投影', () => {
  it('成员与插件卡各成一类行，不并成同一种', () => {
    const rows = feed(MIXED);

    expect(rows.map((row) => row.kind)).toEqual(['view', 'member']);
  });

  it('成员行同时带成员名与专家——同专家的两个成员靠成员名才分得开', () => {
    const rows = feed([
      ...MIXED,
      event(3, {
        type: 'member.started',
        member: '小满',
        workItemId: 'wi-77ab04',
        expert: 'researcher',
        task: '复核数据来源',
      }),
    ]);
    const members = rows.filter((row) => row.kind === 'member');

    expect(members.map((row) => [row.name, row.expert])).toEqual([
      ['阿岚', 'researcher'],
      ['小满', 'researcher'],
    ]);
  });

  it('成员行保留开始事件记录的实际运行环境', () => {
    const rows = feed([
      event(1, {
        type: 'member.started',
        member: '幻灯片开发',
        workItemId: 'wi-local',
        expert: 'slide-developer',
        task: '生成演示文稿',
        execution: { kind: 'local-cli', provider: 'claude' },
      }),
    ]);

    expect(rows[0]?.execution).toEqual({ kind: 'local-cli', provider: 'claude' });
  });

  it('同一个成员在两项工作上跑，是两行而不是互相覆盖', () => {
    const rows = feed([
      ...MIXED,
      event(3, {
        type: 'member.started',
        member: '阿岚',
        workItemId: 'wi-4d0e88',
        expert: 'writer',
        task: '写结论',
      }),
    ]);

    expect(rows.filter((row) => row.kind === 'member').map((row) => row.preview)).toEqual([
      '把协议闸门核一遍',
      '写结论',
    ]);
  });

  it('状态变更落回同一行，不新起一行', () => {
    const rows = feed([
      ...MIXED,
      event(3, {
        type: 'member.status',
        member: '阿岚',
        workItemId: 'wi-9f3c21',
        status: 'interrupted',
        reason: '团长撤回',
      }),
    ]);
    const members = rows.filter((row) => row.kind === 'member');

    expect(members).toHaveLength(1);
    expect(members[0]?.status).toBe('interrupted');
    expect(members[0]?.frozen).toBe(true);
  });

  it('刚起来的成员是运行中且未定稿——收尾之前那张卡还得转着', () => {
    const rows = feed(MIXED);
    const member = rows.find((row) => row.kind === 'member');

    expect(member?.status).toBe('running');
    expect(member?.frozen).toBe(false);
  });

  it('报告把任务换成结论，并带上终态与定位符', () => {
    const rows = feed([
      ...MIXED,
      event(3, {
        type: 'member.report',
        member: '阿岚',
        workItemId: 'wi-9f3c21',
        status: 'completed',
        summary: '三处闸门都对得上',
        locator: 'blob:abc',
      }),
    ]);
    const member = rows.find((row) => row.kind === 'member');

    expect([member?.status, member?.preview, member?.locator]).toEqual([
      'completed',
      '三处闸门都对得上',
      'blob:abc',
    ]);
  });

  /**
   * 这条此前用的状态是 `'running'`——**恰好是唯一看不出区别的那个输入**：开始帧无条件
   * 把状态写成 `'running'`，而它与旧值相同，于是"新的有就用新的、没有才留旧的"这条
   * 规矩有没有被违反，从断言上完全看不出来。场景覆盖到了，输入挑成了不可能失败的那个。
   * 换成一个终态，那条缺陷当场现形。
   */
  it('先收到终态、后收到开始（断线续传）时，状态与专家名都不被反向抹掉', () => {
    const rows = feed([
      pluginCard(1),
      event(2, {
        type: 'member.status',
        member: '阿岚',
        workItemId: 'wi-9f3c21',
        status: 'failed',
      }),
      event(3, {
        type: 'member.started',
        member: '阿岚',
        workItemId: 'wi-9f3c21',
        expert: 'researcher',
        task: '把协议闸门核一遍',
      }),
    ]);
    const members = rows.filter((row) => row.kind === 'member');

    expect(members).toHaveLength(1);
    expect([members[0]?.expert, members[0]?.status, members[0]?.frozen]).toEqual([
      'researcher',
      'failed',
      true,
    ]);
  });

  /**
   * **一帧晚到的开始，不许把已经收场的那位打回运行中。**
   *
   * 后果不止是那张卡一直转圈：`frozen` 跟着变回 `false`，而黑板的触发器判的正是终态
   * （`use-team-board.ts` 的 `isDoneStatus`）——它于是一次都不响，那位成员的结论
   * 一辈子不上屏，全链路零报错。结论摘要同理，不能被那句"它领了什么活"盖回去。
   */
  it('结论先到、开始帧后到时，终态与结论都留着——不被打回运行中', () => {
    const rows = feed([
      pluginCard(1),
      event(2, {
        type: 'member.report',
        member: '阿岚',
        workItemId: 'wi-9f3c21',
        status: 'failed',
        summary: '闸门第三处对不上',
      }),
      event(3, {
        type: 'member.started',
        member: '阿岚',
        workItemId: 'wi-9f3c21',
        expert: 'researcher',
        task: '把协议闸门核一遍',
      }),
    ]);
    const member = rows.find((row) => row.kind === 'member');

    expect([member?.status, member?.preview, member?.frozen]).toEqual([
      'failed',
      '闸门第三处对不上',
      true,
    ]);
  });
});

describe('成员还在跑时的进度', () => {
  /*
   * **实测那一幕**：一位跑本机 `claude -p` 的成员可以跑三十分钟，而这段时间里卡片上
   * 只有一条绕着边框跑的光带——"看不见它在干活"与"它没干活"在屏幕上不可分辨。
   *
   * 进度落在 `preview` 上而不是新开一栏：那一栏的契约本来就是"交给它的任务；收尾之后
   * 是它的结论摘要"（`TeamMemberRow.task`），而卡片正文早已按 `live={status==='running'}`
   * 渲染——那个元素就是为这件事造的。任务正文另有一份在 `workTitle` 上，不会丢。
   */
  it('跑着的时候把最新一句进度摆到正文上', () => {
    const rows = feed([
      ...MIXED,
      event(3, { type: 'member.progress', member: '阿岚', workItemId: 'wi-9f3c21', note: '读 A' }),
      event(4, { type: 'member.progress', member: '阿岚', workItemId: 'wi-9f3c21', note: '读 B' }),
    ]);
    const member = rows.find((row) => row.kind === 'member');

    // 后一句整个替换前一句：它是"此刻在做什么"，不是一段还没结束的文本。
    expect(member?.preview).toBe('读 B');
    // 任务正文没丢——回查标题的人此刻仍然需要它。
    expect(member?.workTitle).toBe('把协议闸门核一遍');
    expect(member?.status).toBe('running');
  });

  /*
   * **收场之后到的进度一个字都不许写**。这条不是假想：协议里三帧都带定位信息，
   * 正是因为断线续传时消费者真的会乱序收到——一句迟到的进度盖掉结论，那张卡上
   * 唯一有信息量的东西就没了，而全链路零报错。
   */
  it('收场之后迟到的进度不覆盖结论', () => {
    const rows = feed([
      ...MIXED,
      event(3, {
        type: 'member.report',
        member: '阿岚',
        workItemId: 'wi-9f3c21',
        status: 'completed',
        summary: '闸门核完了',
      }),
      event(4, { type: 'member.progress', member: '阿岚', workItemId: 'wi-9f3c21', note: '读 C' }),
    ]);

    expect(rows.find((row) => row.kind === 'member')?.preview).toBe('闸门核完了');
  });

  it('进度不改状态——它说的是"在做什么"，不是"收没收场"', () => {
    const rows = feed([
      ...MIXED,
      event(3, {
        type: 'member.status',
        member: '阿岚',
        workItemId: 'wi-9f3c21',
        status: 'failed',
        reason: '起不来',
      }),
      event(4, { type: 'member.progress', member: '阿岚', workItemId: 'wi-9f3c21', note: '读 C' }),
    ]);
    const member = rows.find((row) => row.kind === 'member');

    expect(member?.status).toBe('failed');
    expect(member?.reason).toBe('起不来');
  });
});
