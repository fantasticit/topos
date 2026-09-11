/**
 * **一位成员在转录里只画一次**（`design.md` D10 / D14）。
 *
 * 这一份钉的是吸附判据本身：谁被摘走、谁留在原地、摘走的几段怎么接。它是纯函数，
 * 与"卡上摆成什么样"无关——那一层由 `team-member-merge.test.tsx` 钉。
 */
import { describe, expect, it } from 'vitest';

import {
  splitMemberTurns,
  type MemberTurnLookup,
} from '@/features/conversation/model/transcript/member-turns.js';
import type {
  GuiRow,
  TranscriptBlock,
} from '@/features/conversation/model/transcript/transcript-types.js';

function memberRow(name: string, workItemId: string): GuiRow {
  return {
    id: `member::${name}::${workItemId}`,
    kind: 'member',
    seq: 1,
    frozen: false,
    name,
    status: 'running',
  };
}

function execRow(runId: string, speaker: string, seq: number): GuiRow {
  return { id: `${runId}-${String(seq)}`, kind: 'tool', seq, frozen: false, runId, speaker };
}

function leaderBlock(rows: readonly GuiRow[]): TranscriptBlock {
  return { kind: 'assistant', rows };
}

/** 宿主查任务表得到的那一格。`@` 出来的那次没有成员名。 */
function lookup(
  table: Readonly<Record<string, { member?: string; project?: string }>>,
): MemberTurnLookup {
  return (runId) => table[runId];
}

describe('成员执行段的吸附', () => {
  it('名册上有这位成员时，那一段从顶层摘走', () => {
    const blocks = [
      leaderBlock([memberRow('复核', 'w-1')]),
      leaderBlock([execRow('m1', 'Claude Code', 2)]),
    ];

    const split = splitMemberTurns(blocks, lookup({ m1: { member: '复核', project: '/repo' } }));

    expect(split.blocks).toEqual([blocks[0]]);
    expect(split.turns.get('复核')?.rows).toEqual([execRow('m1', 'Claude Code', 2)]);
    expect(split.turns.get('复核')?.project).toBe('/repo');
  });

  /**
   * **落点不在就不许吸走。** 成员的身份三帧不落盘，重开会话时名册卡不在场而执行帧
   * 照样回来——吸附一个不存在的落点等于把这一段静默丢掉，而没有任何一处会报错。
   */
  it('名册上没有这位成员时，那一段留在原地', () => {
    const blocks = [leaderBlock([execRow('m1', 'Claude Code', 1)])];

    const split = splitMemberTurns(blocks, lookup({ m1: { member: '复核', project: '/repo' } }));

    expect(split.blocks).toEqual(blocks);
    expect(split.turns.size).toBe(0);
  });

  /** 同一位成员的几段接成一条流，顺序就是它们到达的顺序。 */
  it('同一位成员的几段接成一条流', () => {
    const blocks = [
      leaderBlock([memberRow('复核', 'w-1')]),
      leaderBlock([execRow('m1', 'Claude Code', 2)]),
      leaderBlock([execRow('m2', 'Claude Code', 3)]),
    ];

    const split = splitMemberTurns(
      blocks,
      lookup({ m1: { member: '复核' }, m2: { member: '复核' } }),
    );

    expect(split.blocks).toEqual([blocks[0]]);
    expect(split.turns.get('复核')?.rows.map((row) => row.seq)).toEqual([2, 3]);
  });

  /** 起手帧晚于执行帧（续传时真的会这样）：**按落点判，不按前后判**。 */
  it('名册卡出现在执行段后面时照样吸得走', () => {
    const blocks = [
      leaderBlock([execRow('m1', 'Claude Code', 1)]),
      leaderBlock([memberRow('复核', 'w-1')]),
    ];

    const split = splitMemberTurns(blocks, lookup({ m1: { member: '复核' } }));

    expect(split.blocks).toEqual([blocks[1]]);
    expect(split.turns.get('复核')?.rows).toHaveLength(1);
  });

  /** 对照组：用户亲手 `@` 出来的那一段**不从属于任何人**，一格未动。 */
  it('@ 出来的那一段不被吸走', () => {
    const blocks = [
      leaderBlock([memberRow('复核', 'w-1')]),
      leaderBlock([execRow('x1', 'Claude Code', 2)]),
    ];

    const split = splitMemberTurns(blocks, lookup({ x1: { project: '/ws' } }));

    expect(split.blocks).toEqual(blocks);
    expect(split.turns.size).toBe(0);
  });

  /** 查不到任务表（历史回放、宿主还没答上来）：一段都不吸，转录退回今天的样子。 */
  it('没有任务表时一段都不吸', () => {
    const blocks = [
      leaderBlock([memberRow('复核', 'w-1')]),
      leaderBlock([execRow('m1', 'Claude Code', 2)]),
    ];

    const split = splitMemberTurns(blocks, undefined);

    expect(split.blocks).toEqual(blocks);
    expect(split.turns.size).toBe(0);
  });

  /** 任务表答不出目录（非 Git 目录、宿主还没答上来）：**不编一个**。 */
  it('任务表没有目录时不写这一格', () => {
    const blocks = [
      leaderBlock([memberRow('复核', 'w-1')]),
      leaderBlock([execRow('m1', 'Claude Code', 2)]),
    ];

    const split = splitMemberTurns(blocks, lookup({ m1: { member: '复核' } }));

    expect(split.turns.get('复核')).toEqual({ rows: [execRow('m1', 'Claude Code', 2)] });
  });

  /**
   * **有主的工作项要全量数出来**（不只是某一张卡上的）：黑板留言区拿它去重，
   * 而一次会话可以派好几拨人。漏一个，另一拨人的主题就会被当成无主的画出来——
   * 那是工作项标识，屏幕上一个字符都不该有（D13）。
   */
  it('有主的工作项按整条转录数，不按某一张卡', () => {
    const blocks = [
      leaderBlock([memberRow('勘察', 'w-1')]),
      leaderBlock([memberRow('复核', 'w-2')]),
    ];

    expect([...splitMemberTurns(blocks, lookup({})).ownedWorkItems].sort()).toEqual(['w-1', 'w-2']);
  });

  /** 没有任务表那一档照样数得出来——留言区的去重不该跟着外部任务表一起失效。 */
  it('没有任务表时仍然数得出有主的工作项', () => {
    const blocks = [leaderBlock([memberRow('复核', 'w-1')])];

    expect([...splitMemberTurns(blocks, undefined).ownedWorkItems]).toEqual(['w-1']);
  });

  /** 用户自己的消息块一格未动——它既不是成员段，也不该被吸附逻辑碰到。 */
  it('用户消息块原样留下', () => {
    const user: TranscriptBlock = {
      kind: 'user',
      row: { id: 'u1', kind: 'text', seq: 1, frozen: true, role: 'user' },
    };
    const blocks = [user, leaderBlock([memberRow('复核', 'w-1')])];

    expect(splitMemberTurns(blocks, lookup({})).blocks).toEqual(blocks);
  });
});
