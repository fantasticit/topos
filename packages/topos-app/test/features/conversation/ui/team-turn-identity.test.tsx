/**
 * **同一段转录里有多个执行者时，身份怎么表达。**
 *
 * 用户实测原话：「同样是调用 Claude Code agent，team 和外部 agent 的 UX 差距太大了，
 * 外部 agent 的 UX 更好、更清晰。」差在信息架构，不在观感——直接 `@` 那一边有身份段
 * （谁 / 在哪儿 / 到哪一步），team 那一边一段都没有：团长会话
 * `47161a2a…/events-00000.jsonl` 里 9195 条成员执行帧，每一条只说得出
 * `agent: "Claude Code"`，同一个产品上并行跑着的两位成员在屏幕上是同一个人。
 *
 * ## 合并之后，这一份守的是**降级路径**（2026-09-11）
 *
 * 成员的执行流现在并进名册卡，顶层不再有成员段（`design.md` D10）。下面几条的夹具里
 * **没有 `member.started`**，因此全部落在 D14 那一档——名册卡不在场时退回顶层自己画。
 * 它们没有假绿，但**不再是产品主路径的证据**：主路径由 `team-member-merge.test.tsx` 守。
 *
 * 这一份钉三件事（在降级那一档上）：
 *
 *  1. **团长段与成员段分得开**（`data-turn-owner`）；
 *  2. **成员段拿到与直接 `@` 同等的身份表达**，且多出一格「团里的哪个位置」
 *     （`data-member-turn`）；
 *  3. **多成员并行时每一段各自认得出主人**——两位都跑在 `Claude Code` 上，靠成员名分开。
 *
 * 初稿见 `openspec/changes/topos-team-external-convergence/assets/ux-team-transcript-v1.png`。
 *
 * **一个文案断言都没有**：`topos/no-presentation-assertion` 机检拦着，而且措辞会变、
 * 结构不会——读的全是段根上那几个闭集值。
 */
import { memberWire } from '../../../fixtures/member-wire.js';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { type TranscriptState } from '@/features/conversation/model/transcript/transcript-types.js';
import {
  TranscriptPane,
  type ExternalExecutionLookup,
} from '@/features/conversation/ui/transcript/AppTranscript.js';
import type { ServerFrame } from '@topos/core/protocol';

afterEach(cleanup);

const IDLE = { sessionId: 's', workspaceId: 'w', phase: 'idle', pendingRequests: [] } as never;
const RUNNING = {
  sessionId: 's',
  workspaceId: 'w',
  phase: 'running',
  pendingRequests: [],
} as never;

function frame(runId: string, seq: number, body: Record<string, unknown>): ServerFrame {
  return { v: 2, runId, seq, ts: seq, kind: 'event', event: memberWire(body) } as never;
}

/** 外部 Agent 那一侧发的一条具名消息（成员与 `@` 走的是同一种帧）。 */
function said(runId: string, seq: number, agent: string, text: string): ServerFrame {
  return frame(runId, seq, {
    type: '$unknown',
    unknownType: 'topos.external-agent.message',
    payload: {
      type: 'topos.external-agent.message',
      messageId: `${runId}:answer`,
      agent,
      text,
      done: false,
      replace: false,
    },
  });
}

function feed(frames: readonly ServerFrame[]): TranscriptState {
  return frames.reduce(applyFrame, emptyTranscript());
}

/** 宿主查任务表得到的那一格：产品、目录、以及（只有成员才有的）成员名。 */
function lookup(
  table: Readonly<Record<string, { project: string; member?: string }>>,
): ExternalExecutionLookup {
  return (instructionId) => {
    const row = table[instructionId];
    return row === undefined
      ? undefined
      : {
          provider: 'claude',
          project: row.project,
          ...(row.member === undefined ? {} : { member: row.member }),
        };
  };
}

function turns(root: ParentNode) {
  return [...root.querySelectorAll('article[data-role="assistant"]')].map((turn) => ({
    owner: turn.getAttribute('data-turn-owner'),
    member: turn.getAttribute('data-member-turn'),
    product: turn.getAttribute('data-external-turn'),
    state: turn.getAttribute('data-turn-state'),
    where: turn.querySelector('[data-external-where]')?.getAttribute('data-external-where') ?? null,
  }));
}

describe('团长与成员在同一段转录里', () => {
  it('团长自己的那一段与成员那一段分得开', () => {
    const transcript = feed([
      frame('leader', 1, { type: 'message.delta', channel: 'answer', text: '这件事我派人去办' }),
      said('m1', 1, 'Claude Code', '我先看看这批改动碰了哪些文件'),
    ]);

    const { container } = render(
      <TranscriptPane
        transcript={transcript}
        session={RUNNING}
        externalExecution={lookup({ m1: { project: '/repo', member: '复核' } })}
      />,
    );

    expect(turns(container).map((turn) => turn.owner)).toEqual(['host', 'member']);
  });

  /**
   * **成员那一段要拿到与直接 `@` 同等的身份表达**：产品、目录、状态一样不少，
   * 外加一格直接 `@` 没有、也不该有的「团里的哪个位置」。
   */
  it('成员段说得出谁、跑在谁身上、在哪儿、到哪一步', () => {
    const transcript = feed([said('m1', 1, 'Claude Code', '正在跑用例')]);

    const { container } = render(
      <TranscriptPane
        transcript={transcript}
        session={IDLE}
        externalExecution={lookup({ m1: { project: '/repo/nslide', member: '复核' } })}
      />,
    );

    expect(turns(container)).toEqual([
      {
        owner: 'member',
        member: '复核',
        product: 'Claude Code',
        state: 'running',
        where: '/repo/nslide',
      },
    ]);
  });

  /**
   * **两位成员跑在同一个产品上，仍然分得出谁是谁。** 这一条是团队这一屏与直接 `@`
   * 那一屏唯一的结构性差别：那边一段转录至多一个执行者，这边并发是常态
   * （`@topos/core/protocol` 的 `member.ts`：「成员天生是并发的」）。
   */
  it('两位成员并行时各自认得出主人', () => {
    const transcript = feed([
      frame('leader', 1, { type: 'message.delta', channel: 'answer', text: '拆成两件事同时办' }),
      said('m1', 1, 'Claude Code', '在读代码'),
      said('m2', 1, 'Claude Code', '在跑探针'),
    ]);

    const { container } = render(
      <TranscriptPane
        transcript={transcript}
        session={RUNNING}
        externalExecution={lookup({
          m1: { project: '/repo/nslide', member: '复核' },
          m2: { project: '/repo', member: '勘察' },
        })}
      />,
    );

    const rendered = turns(container);
    expect(rendered.map((turn) => turn.member)).toEqual([null, '复核', '勘察']);
    // 产品名相同——**分开靠的不是它**，这一条正是"只留产品名就分不开"的反证。
    expect(rendered.map((turn) => turn.product)).toEqual([null, 'Claude Code', 'Claude Code']);
    expect(rendered.map((turn) => turn.where)).toEqual([null, '/repo/nslide', '/repo']);
  });

  /**
   * **对照组：`@` 出来的那一段一格都没变。** 任务表上没有成员名，这一段就是
   * `external`——不编一个名字，也不把它算成成员。
   */
  it('@ 出来的那一段仍然判成 external', () => {
    const transcript = feed([said('x1', 1, 'Claude Code', '你好')]);

    const { container } = render(
      <TranscriptPane
        transcript={transcript}
        session={IDLE}
        externalExecution={lookup({ x1: { project: '/ws' } })}
      />,
    );

    expect(turns(container).map((turn) => [turn.owner, turn.member])).toEqual([['external', null]]);
  });

  /**
   * **团长在等成员时，它自己不是"已完成"。**
   *
   * 此前这一档落在主 Agent 那一支的缺省里：一件事都没办完，屏幕上写着「已完成」。
   * 它与「子代理运行中」**必须分开**——用户据此判断的下一步不同（成员在团队面上有名有姓、
   * 可以去看它那一项；子代理匿名、随轮次散）。
   */
  it('团长在等成员时自己的状态是等待成员，不是已完成', () => {
    const transcript = feed([
      frame('leader', 1, { type: 'message.delta', channel: 'answer', text: '派出去了' }),
      frame('leader', 2, {
        type: 'member.started',
        member: '复核',
        workItemId: 'w-1',
        expert: 'local-claude-code',
        task: '审改动集',
      }),
    ]);

    const { container } = render(<TranscriptPane transcript={transcript} session={IDLE} />);

    expect(turns(container).map((turn) => turn.state)).toEqual(['awaiting-member']);
  });

  /**
   * **缺省那一档什么都不摆。**
   *
   * 主 Agent 每一轮收场都是"已完成"，一屏十几轮就是十几枚胶囊——这一格不区分任何两轮，
   * 信息量恒为零；而这一轮收没收场，段尾的耗时与时刻已经说过。外部那一位摆它有不可
   * 替代的理由（**那是另一个进程**），主 Agent 就在眼前。
   *
   * 判据落在**节点在不在**上，不落在文字上：段根的 `data-turn-state` 仍然写着 `settled`，
   * 于是"收场了"与"这一屏压根没有状态渲染"分得开。
   */
  it('主 Agent 收场那一档不摆状态胶囊，段根上的值仍在', () => {
    const transcript = feed([
      frame('leader', 1, { type: 'message.delta', channel: 'answer', text: '办完了' }),
    ]);

    const { container } = render(<TranscriptPane transcript={transcript} session={IDLE} />);
    const turn = container.querySelector('article[data-role="assistant"]');

    expect(turn?.getAttribute('data-turn-state')).toBe('settled');
    expect(turn?.querySelector('[data-turn-state]')).toBeNull();
  });

  /** 对照组：**偏离缺省的那几档一定摆**，否则上面那条会被"干脆一个都不摆"糊弄过去。 */
  it('偏离缺省的那一档一定摆出胶囊，且读的是同一个值', () => {
    const transcript = feed([
      frame('leader', 1, { type: 'message.delta', channel: 'answer', text: '这就查' }),
    ]);

    const { container } = render(<TranscriptPane transcript={transcript} session={RUNNING} />);
    const turn = container.querySelector('article[data-role="assistant"]');

    expect(turn?.querySelector('[data-turn-state]')?.getAttribute('data-turn-state')).toBe(
      turn?.getAttribute('data-turn-state'),
    );
  });

  it('成员收场之后团长这一段才算收场', () => {
    const transcript = feed([
      frame('leader', 1, { type: 'message.delta', channel: 'answer', text: '派出去了' }),
      frame('leader', 2, {
        type: 'member.started',
        member: '复核',
        workItemId: 'w-1',
        expert: 'local-claude-code',
        task: '审改动集',
      }),
      frame('leader', 3, {
        type: 'member.status',
        member: '复核',
        workItemId: 'w-1',
        status: 'completed',
      }),
    ]);

    const { container } = render(<TranscriptPane transcript={transcript} session={IDLE} />);

    expect(turns(container).map((turn) => turn.state)).toEqual(['settled']);
  });
});
