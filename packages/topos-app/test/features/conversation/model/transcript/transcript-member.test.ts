/**
 * **团队成员跑起来了，转录里就得有它自己的一行。**
 *
 * 成员与子代理是两回事：子代理是一次性的上下文防火墙，成员是团里的长期身份、
 * 受编排权约束。投影把两者合成同一种行的话，看板就再也分不出"这是子代理还是成员"
 * ——而那正是这次要修的毛病，因此下面每条用例的帧流里**两种都有**：只有一种时，
 * "成员行不是子代理行"这句话在"压根没有子代理"的情况下也成立，那是一条假绿。
 *
 * 判据是行的结构（kind / 成员名 / 专家 / 状态），不是文案。
 */
import { describe, expect, it } from 'vitest';

import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { type GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
import type { ServerFrame } from '@topos/core/protocol';

function event(seq: number, body: Record<string, unknown>): ServerFrame {
  return { v: 1, runId: 'r1', seq, ts: seq, kind: 'event', event: body } as never;
}

function feed(frames: readonly ServerFrame[]): readonly GuiRow[] {
  return frames.reduce(applyFrame, emptyTranscript()).rows;
}

/** 同一批帧里两种执行体都有：少了任何一种，下面的"分得开"就退化成空转。 */
const MIXED: readonly ServerFrame[] = [
  event(1, { type: 'subagent.started', id: 'sa1', expert: 'researcher', task: '查端点定价' }),
  event(2, {
    type: 'member.started',
    member: '阿岚',
    workItemId: 'wi-9f3c21',
    expert: 'researcher',
    task: '把协议闸门核一遍',
  }),
];

describe('成员事件的投影', () => {
  it('成员与子代理各成一类行，不并成同一种', () => {
    const rows = feed(MIXED);

    expect(rows.map((row) => row.kind)).toEqual(['subagent', 'member']);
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
        execution: { kind: 'local-cli', provider: 'claude-code' },
      }),
    ]);

    expect(rows[0]?.execution).toEqual({ kind: 'local-cli', provider: 'claude-code' });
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
      event(1, { type: 'subagent.started', id: 'sa1', expert: 'writer', task: '写' }),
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
      event(1, { type: 'subagent.started', id: 'sa1', expert: 'writer', task: '写' }),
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
