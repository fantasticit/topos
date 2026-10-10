/**
 * **同一段转录里有多个外部执行者时，身份怎么表达。**
 *
 * 用户实测：同样是调用 Claude Code，小队里那一位与直接 `@` 的那一位体验差距太大——同一个
 * 产品上并行跑着的两位执行者在屏幕上是同一个人。硬切 C6 之后平台不再认识「成员」：宿主查任务表
 * 给出的那一格只是一个**不透明的标签**（`ExternalExecutionLookup.label`，例如团队插件填的成员名），
 * 平台照它把段分开、摆在抬头上，不解释它是什么。
 *
 * 这一份钉三件事：
 *
 *  1. **主 Agent 的段与外部执行段分得开**（`data-turn-owner`）；
 *  2. **带标签的外部段与直接 `@` 同等的身份表达**，多出一格标签（`data-turn-label`）；
 *  3. **并行时每一段各自认得出主人**——两位都跑在 `Claude Code` 上，靠标签分开。
 *
 * **一个文案断言都没有**（`topos/no-presentation-assertion`）：读的全是段根上那几个闭集值。
 */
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
  return { v: 2, runId, seq, ts: seq, kind: 'event', event: body } as never;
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

/** 宿主查任务表得到的那一格：产品、目录、以及（插件填的）标签。 */
function lookup(
  table: Readonly<Record<string, { project: string; label?: string }>>,
): ExternalExecutionLookup {
  return (instructionId) => {
    const row = table[instructionId];
    return row === undefined
      ? undefined
      : {
          provider: 'claude',
          project: row.project,
          ...(row.label === undefined ? {} : { label: row.label }),
        };
  };
}

function turns(root: ParentNode) {
  return [...root.querySelectorAll('article[data-role="assistant"]')].map((turn) => ({
    owner: turn.getAttribute('data-turn-owner'),
    label: turn.getAttribute('data-turn-label'),
    product: turn.getAttribute('data-external-turn'),
    state: turn.getAttribute('data-turn-state'),
    where: turn.querySelector('[data-external-where]')?.getAttribute('data-external-where') ?? null,
  }));
}

describe('主 Agent 与外部执行者在同一段转录里', () => {
  it('主 Agent 自己的那一段与外部执行那一段分得开', () => {
    const transcript = feed([
      frame('leader', 1, { type: 'message.delta', channel: 'answer', text: '这件事我派人去办' }),
      said('m1', 1, 'Claude Code', '我先看看这批改动碰了哪些文件'),
    ]);

    const { container } = render(
      <TranscriptPane
        transcript={transcript}
        session={RUNNING}
        externalExecution={lookup({ m1: { project: '/repo', label: '复核' } })}
      />,
    );

    expect(turns(container).map((turn) => turn.owner)).toEqual(['host', 'external']);
  });

  /**
   * **成员那一段要拿到与直接 `@` 同等的身份表达**：产品、目录、状态一样不少，
   * 外加一格直接 `@` 没有、也不该有的「团里的哪个位置」。
   */
  it('带标签的外部段说得出谁、跑在谁身上、在哪儿、到哪一步', () => {
    const transcript = feed([said('m1', 1, 'Claude Code', '正在跑用例')]);

    const { container } = render(
      <TranscriptPane
        transcript={transcript}
        session={IDLE}
        externalExecution={lookup({ m1: { project: '/repo/nslide', label: '复核' } })}
      />,
    );

    expect(turns(container)).toEqual([
      {
        owner: 'external',
        label: '复核',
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
  it('两位外部执行者并行时各自认得出主人', () => {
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
          m1: { project: '/repo/nslide', label: '复核' },
          m2: { project: '/repo', label: '勘察' },
        })}
      />,
    );

    const rendered = turns(container);
    expect(rendered.map((turn) => turn.label)).toEqual([null, '复核', '勘察']);
    // 产品名相同——**分开靠的不是它**，这一条正是"只留产品名就分不开"的反证。
    expect(rendered.map((turn) => turn.product)).toEqual([null, 'Claude Code', 'Claude Code']);
    expect(rendered.map((turn) => turn.where)).toEqual([null, '/repo/nslide', '/repo']);
  });

  /**
   * **对照组：`@` 出来的那一段没有标签。** 任务表上没有标签，平台不编一个名字。
   */
  it('@ 出来的那一段没有标签', () => {
    const transcript = feed([said('x1', 1, 'Claude Code', '你好')]);

    const { container } = render(
      <TranscriptPane
        transcript={transcript}
        session={IDLE}
        externalExecution={lookup({ x1: { project: '/ws' } })}
      />,
    );

    expect(turns(container).map((turn) => [turn.owner, turn.label])).toEqual([['external', null]]);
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
});
