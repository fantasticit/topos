/**
 * **台账要真的被帧流喂到**（Wire）。
 *
 * 纯函数全绿不等于诊断页上有东西：本仓真出现过「有实现、有用例、有导出，全仓零
 * 调用者」。判据因此落在 `reduceLive` 收下一个信封之后台账里有没有那一条。
 */
import { describe, expect, it } from 'vitest';

import { emptyLive, reduceLive } from '@/app/composition/live-state.js';
import { failedRunsOf, runsOf } from '@/features/diagnostics/model/run-ledger.js';
import { type AgentEnvelope } from '@/platform/host/contracts/client-envelope.js';

function frameOf(runId: string, seq: number, event: Record<string, unknown>): AgentEnvelope {
  return {
    type: 'frame',
    sessionId: 's1',
    frame: { v: 1, ts: seq, kind: 'event', seq, runId, event },
  } as unknown as AgentEnvelope;
}

describe('运行台账接在帧流上', () => {
  it('收下一次运行的帧之后，台账里认得出这条会话开过那次运行', () => {
    const state = reduceLive(emptyLive(), {
      type: 'envelope',
      envelope: frameOf('r1', 1, { type: 'run.started', runId: 'r1' }),
    });

    expect(runsOf(state.runs, 's1').map((run) => run.runId)).toEqual(['r1']);
  });

  /**
   * 失败的运行要**带着码**进台账：诊断页的归因认码不认话，少了它整条链上就只剩
   * 一句中文，而那正是本 change 一直在防的事。
   */
  it('失败收场之后进得了失败清单，并带着结构化错误码', () => {
    let state = reduceLive(emptyLive(), {
      type: 'envelope',
      envelope: frameOf('r1', 1, { type: 'run.started', runId: 'r1' }),
    });
    state = reduceLive(state, {
      type: 'envelope',
      envelope: frameOf('r1', 2, {
        type: 'run.finished',
        status: 'error',
        usage: {},
        error: { code: 'TOOL_EXECUTION_IMPOSSIBLE', message: '停了' },
      }),
    });

    expect(failedRunsOf(state.runs).map((run) => [run.runId, run.errorCode])).toEqual([
      ['r1', 'TOOL_EXECUTION_IMPOSSIBLE'],
    ]);
  });

  it('好好收场的运行不进失败清单', () => {
    const state = reduceLive(emptyLive(), {
      type: 'envelope',
      envelope: frameOf('r1', 1, { type: 'run.finished', status: 'ok', usage: {} }),
    });

    expect(failedRunsOf(state.runs)).toEqual([]);
  });
});
