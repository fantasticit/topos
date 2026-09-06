/**
 * 失败清单的**聚合那一层**。
 *
 * 为什么单独测而不是靠渲染整棵树：这几条判断全是"算错了也很正常"的那一类——
 * 哪两次算同一件事、时间跨度怎么算、只有一次带时刻时跨度该不该给——而渲染层的
 * 用例只答得出"屏幕上有几张卡片"。判据落在这里，变异检验才咬得住（把分组键改坏
 * 必须当场红）。
 *
 * **一条断言文案都没有**：措辞来自 `@topos/doctor`，随时会改；这里钉的是分组、
 * 条数、时刻与根因码。
 */
import { describe, expect, it } from 'vitest';

import { failureGroupsOf } from '@/features/diagnostics/model/failure-groups.js';
import type { RunRecord } from '@/features/diagnostics/model/run-ledger.js';

function failed(patch: Partial<RunRecord> & { runId: string }): RunRecord {
  return { sessionId: 's1', status: 'error', ...patch };
}

/** 台账给的顺序：**最近的在前**（`failedRunsOf` 就是这么给的）。 */
function connreset(runId: string, finishedAt: number): RunRecord {
  return failed({ runId, errorCode: 'ECONNRESET', finishedAt });
}

describe('失败清单的聚合', () => {
  /**
   * **同一件事发生三次就是一组。**
   *
   * 三条一字不差的卡片占满整屏，既淹没了别的失败类型，也让人以为出了三种不同的
   * 问题。判据是"一组"与"三次"，以及**措辞只有一份**（挂在组上，不是每次一份）。
   */
  it('同一个错误码的三次失败并成一组，措辞只留一份', () => {
    const groups = failureGroupsOf(
      [connreset('r3', 3_000), connreset('r2', 2_000), connreset('r1', 1_000)],
      '',
    );

    expect(groups).toHaveLength(1);
    expect([groups[0]?.errorCode, groups[0]?.runs.length]).toEqual(['ECONNRESET', 3]);
    // 措辞是组的属性：每次一份的话，这里会是三份。
    expect(groups[0]?.advice?.cause).toBe('unrecognized-run-error');
  });

  /**
   * **错误码不同就不是同一件事。**
   *
   * 认不出的那一档会把原样收到的码接进措辞里，两个码并成一组等于用一句话
   * 解释两件事——而屏幕上那句话看起来毫无破绽。
   */
  it('错误码不同的失败各成一组', () => {
    const groups = failureGroupsOf(
      [
        failed({ runId: 'r2', errorCode: 'MODEL_CALL_FAILED', finishedAt: 2_000 }),
        failed({ runId: 'r1', errorCode: 'ECONNRESET', finishedAt: 1_000 }),
      ],
      '',
    );

    expect(groups.map((one) => one.errorCode)).toEqual(['MODEL_CALL_FAILED', 'ECONNRESET']);
    expect(groups.map((one) => one.advice?.cause)).toEqual([
      'model-call-failed',
      'unrecognized-run-error',
    ]);
  });

  /**
   * **根因相同、码不同，照样是两件事。**
   *
   * 认不出的那一档（`unrecognized-run-error`）会把**原样收到的码接进措辞里**，
   * 所以两个认不出的码虽然同一个根因，摆出来的却是两句不同的话。并成一组的话
   * 屏幕上只剩其中一个码，另一个静默消失——而那个码正是这一档唯一有用的线索
   * （「把上面那个码原样报上来」）。
   *
   * 这一条钉的就是**分组键里的运行错误码**：把它从键里拿掉，这一条必红。
   */
  it('同一个根因下的两个不同错误码不并组', () => {
    const groups = failureGroupsOf(
      [
        failed({ runId: 'r2', errorCode: 'ETIMEDOUT', finishedAt: 2_000 }),
        failed({ runId: 'r1', errorCode: 'ECONNRESET', finishedAt: 1_000 }),
      ],
      '',
    );

    expect(groups.map((one) => one.errorCode)).toEqual(['ETIMEDOUT', 'ECONNRESET']);
    // 两条确实同一个根因——这一条钉的是"根因相同也不许合并"。
    expect(groups.every((one) => one.advice?.cause === 'unrecognized-run-error')).toBe(true);
  });

  /**
   * **码相同（都没有）、根因不同，也是两件事。**
   *
   * 「失败了却一个码都没落下」与「轮数预算用尽」的下一步毫不相干，而两者的运行
   * 错误码同样缺席。这一条钉的是**分组键里的根因**：把它从键里拿掉，这一条必红。
   */
  it('都没有错误码但根因不同的两档不并组', () => {
    const groups = failureGroupsOf(
      [
        failed({ runId: 'r2', status: 'max_turns', finishedAt: 2_000 }),
        failed({ runId: 'r1', status: 'error', finishedAt: 1_000 }),
      ],
      '',
    );

    expect(groups.map((one) => one.advice?.cause)).toEqual([
      'max-turns-exhausted',
      'unrecorded-run-error',
    ]);
    expect(groups.map((one) => one.runs.length)).toEqual([1, 1]);
  });

  /**
   * **是谁掐的不一样就不是同一件事**：那句话原样摆在归因里，两种掐法并成一组，
   * 屏幕上只剩其中一句，另一句静默消失。
   */
  it('中止的两次，掐的人不同就各成一组', () => {
    const groups = failureGroupsOf(
      [
        failed({ runId: 'r2', status: 'interrupted', interruptedBy: '这条会话被归档了' }),
        failed({ runId: 'r1', status: 'interrupted', interruptedBy: '用户手动停止' }),
      ],
      '',
    );

    expect(groups.map((one) => one.interruptedBy)).toEqual(['这条会话被归档了', '用户手动停止']);
  });

  /**
   * **时间是这一页最要紧的那一列**：「连着炸三次」与「三天里各炸一次」的处置完全
   * 不同，而两者在只有码的清单上一模一样。
   */
  it('一组给得出最早、最近与前后跨度', () => {
    const groups = failureGroupsOf(
      [connreset('r3', 40_000), connreset('r2', 10_000), connreset('r1', 1_000)],
      '',
    );

    expect([groups[0]?.firstAt, groups[0]?.lastAt, groups[0]?.spanMs]).toEqual([
      1_000, 40_000, 39_000,
    ]);
  });

  /**
   * **只有一次带时刻时跨度缺席，不是 0。**
   *
   * 给 0 等于断言"这几次挤在同一瞬间"，而事实是"另外两次的时刻没记下来"——
   * 这两件事的处置完全不同，而屏幕上那个 0 看起来毫无破绽（design D8 的同一条）。
   */
  it('只有一次带时刻时不给跨度', () => {
    const groups = failureGroupsOf(
      [connreset('r2', 5_000), failed({ runId: 'r1', errorCode: 'ECONNRESET' })],
      '',
    );

    expect([groups[0]?.firstAt, groups[0]?.lastAt, groups[0]?.spanMs]).toEqual([
      5_000,
      5_000,
      undefined,
    ]);
  });

  /** 一次都没带时刻时，三个时间字段整个缺席——不拿"现在"顶上。 */
  it('一次都没带时刻时三个时间字段全缺席', () => {
    const groups = failureGroupsOf(
      [
        failed({ runId: 'r2', errorCode: 'ECONNRESET' }),
        failed({ runId: 'r1', errorCode: 'ECONNRESET' }),
      ],
      '',
    );

    expect([groups[0]?.firstAt, groups[0]?.lastAt, groups[0]?.spanMs]).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
  });

  /**
   * **组的顺序跟着"最近一次"走**，组内保持台账给的顺序（最近的在前）。
   * 按字典序或按条数排的话，昨天那一类会压在刚刚炸的那一类前面。
   */
  it('最近出事的那一组排在最前，组内也是最近的在前', () => {
    const groups = failureGroupsOf(
      [
        failed({ runId: 'r4', errorCode: 'MODEL_CALL_FAILED', finishedAt: 9_000 }),
        connreset('r3', 8_000),
        connreset('r2', 7_000),
        connreset('r1', 6_000),
      ],
      '',
    );

    expect(groups.map((one) => one.errorCode)).toEqual(['MODEL_CALL_FAILED', 'ECONNRESET']);
    expect(groups[1]?.runs.map((run) => run.runId)).toEqual(['r3', 'r2', 'r1']);
  });

  /**
   * 清单这一侧只有运行错误码，**细化不到就退回笼统那一档**——不猜。
   * 「沙箱根不在盘上」与「本机没有后端」的下一步毫不相干，而它俩要工具码才分得开。
   */
  it('只有运行错误码时给笼统那一档，不猜细分根因', () => {
    const groups = failureGroupsOf(
      [failed({ runId: 'r1', errorCode: 'TOOL_EXECUTION_IMPOSSIBLE', finishedAt: 1 })],
      '（这台机器上该装什么，由宿主按平台说了算）',
    );

    expect(groups[0]?.advice?.cause).toBe('tool-execution-impossible');
  });

  it('一条失败都没有时给空清单', () => {
    expect(failureGroupsOf([], '')).toEqual([]);
  });
});
