/**
 * 失败归因的**判定那一半**（`topos-observability` §7）。
 *
 * 这里断的全是**码与结构**，一个字的措辞都不断——措辞在 `attribution-report.test.ts`。
 * 分开的理由与 `facts.ts` / `report.ts` 那一对一模一样：判定要能被变异检验杀死，
 * 而混进文案的断言会在改一句话时误红、在算错时照绿。
 *
 * ## 为什么这里不再有"把文案换成乱码"那一组用例
 *
 * 它们守的是「归因不读 `session.notice.message`、不读 `tool.result.output`」。
 * 那条不变式**现在由类型自己扛着**：`RunFailureInput` 里根本没有任何一个字段装得下
 * 一句人话，本模块因此连读的机会都没有。用例只能验"没读"，签名做到的是"读不到"。
 */
import { TOOL_FAILURE_CLASSIFICATION } from '@topos/core';
import { describe, expect, it } from 'vitest';

import { FAILURE_CAUSES, attributeRunFailure } from '@/attribution.js';

const AT = 1_700_000_000_000;

describe('今天真实撞到的那次：沙箱根不在盘上', () => {
  /**
   * 现场是这样的：某工作区的沙箱根目录不在盘上 → 子进程 cwd 不存在 → Node 报
   * `spawn /usr/bin/env ENOENT`。**那句错误信息在说「这台机器没有 env 命令」，
   * 而那个文件明明在**——照文案排障的人会去查 PATH，查一整天也查不出所以然。
   *
   * 结构化的那条路一步到位：`tool.result.code` 是 `launch-failed`，循环据此判 never-ran
   * 并以 `TOOL_EXECUTION_IMPOSSIBLE` 收场。用户看到的"刚说一句话就整轮停了"，
   * 到这里才第一次有了名字。
   */
  it('launch-failed + TOOL_EXECUTION_IMPOSSIBLE → 进程没起来，且循环已判 never-ran', () => {
    expect(
      attributeRunFailure({
        runId: 'run-1',
        status: 'error',
        errorCode: 'TOOL_EXECUTION_IMPOSSIBLE',
        toolErrorCodes: ['launch-failed'],
        at: AT,
      }),
    ).toEqual({
      runId: 'run-1',
      cause: 'tool-launch-failed',
      failureClass: 'never-ran',
      runErrorCode: 'TOOL_EXECUTION_IMPOSSIBLE',
      toolErrorCode: 'launch-failed',
      at: AT,
    });
  });

  /**
   * **never-ran 那一档的分类不是本包算的**，是循环落在日志里的：它选了
   * `TOOL_EXECUTION_IMPOSSIBLE` 这个码，而那个码的定义就是「有工具根本没能执行」。
   * 本包再照 `ToolErrorCode` 写一张分类表，就是同一个判断的第二份——本仓反复强调
   * 两处判定必然漂移。这条钉的正是「读的是日志里的事实，不是重算」。
   */
  it('运行没以 TOOL_EXECUTION_IMPOSSIBLE 收场时，不替循环补一个分类', () => {
    expect(
      attributeRunFailure({
        runId: 'run-1',
        status: 'error',
        errorCode: 'TOOL_FAILURE_BUDGET_EXHAUSTED',
        toolErrorCodes: ['command-failed'],
      }),
    ).toEqual({
      runId: 'run-1',
      cause: 'tool-failure-budget-exhausted',
      runErrorCode: 'TOOL_FAILURE_BUDGET_EXHAUSTED',
    });
  });
});

describe('按根因分类', () => {
  const sandboxCases = [
    ['sandbox-unavailable', 'sandbox-unavailable'],
    ['sandbox-mode-not-confinable', 'sandbox-not-confinable'],
    ['enforcement-insufficient', 'sandbox-enforcement-insufficient'],
    ['sandbox-runner-failure', 'sandbox-runner-failure'],
    ['launch-failed', 'tool-launch-failed'],
    ['approval-target-changed', 'approval-target-changed'],
  ] as const;

  it.each(sandboxCases)('工具码 %s 归到根因 %s', (toolCode, cause) => {
    const attribution = attributeRunFailure({
      runId: 'run-1',
      status: 'error',
      errorCode: 'TOOL_EXECUTION_IMPOSSIBLE',
      toolErrorCodes: [toolCode],
    });

    expect([attribution?.cause, attribution?.toolErrorCode]).toEqual([cause, toolCode]);
  });

  /**
   * **core 说是 never-ran 的码，这里一个都不许落进笼统那一档。**
   *
   * never-ran 家族是从 core 那张分类表**当场读出来**的，不是照抄一份：登记表少一格时
   * 那一条会静默降级成「有工具没能执行，但说不出是哪一种」——一句正确却没用的话，
   * 而静默正是这里最不该出现的东西。
   *
   * 每个码还必须归到**各自专属**的根因：「本机没有后端」要去装一个，「策略是不受限
   * 模式」要去改策略，「工作目录不在盘上」要去看那个目录——下一步互不相干，
   * 合并成一句"沙箱有问题"是最省事也最没用的做法。
   */
  it('core 认定为 never-ran 的每个码都归到各自专属的根因', () => {
    const neverRanCodes = Object.entries(TOOL_FAILURE_CLASSIFICATION)
      .filter(([, failureClass]) => failureClass === 'never-ran')
      .map(([code]) => code);
    const causes = neverRanCodes.map(
      (code) =>
        attributeRunFailure({
          status: 'error',
          errorCode: 'TOOL_EXECUTION_IMPOSSIBLE',
          toolErrorCodes: [code],
        })?.cause,
    );

    // 家族空掉的话，下面那条断言会以"空集合等于空集合"的形式假绿。
    expect(neverRanCodes.length).toBeGreaterThanOrEqual(sandboxCases.length);
    expect([
      causes.filter((cause) => cause === 'tool-execution-impossible'),
      new Set(causes).size,
    ]).toEqual([[], neverRanCodes.length]);
  });

  it.each([
    ['MODEL_CALL_FAILED', 'model-call-failed'],
    ['TOOL_FAILURE_BUDGET_EXHAUSTED', 'tool-failure-budget-exhausted'],
    /*
     * **死路与预算耗尽是两个根因，不许合并。**
     *
     * 预算耗尽说的是"失败了很多次"，下一步是去读工具最后几次的输出；死路说的是
     * "这条路本身是死的"（只读运行里反复试写就是它），下一步是换一件事做、或者
     * 由人把这次运行的配置改掉。合成一档，用户读到的建议对其中一半的情形是错的。
     */
    ['TOOL_FAILURE_DEAD_END', 'tool-dead-end'],
    ['TOOL_INPUT_TRUNCATED', 'tool-input-truncated'],
    ['RUN_ABORTED', 'interrupted'],
  ])('运行错误码 %s 归到根因 %s', (errorCode, cause) => {
    expect(attributeRunFailure({ runId: 'run-1', status: 'error', errorCode })?.cause).toBe(cause);
  });

  it.each([
    ['interrupted', 'interrupted'],
    ['max_turns', 'max-turns-exhausted'],
    ['truncated', 'output-truncated'],
    ['unknown_stop', 'unrecognized-stop-reason'],
  ] as const)('终态 %s 自己就说得出根因 %s，不必等错误码', (status, cause) => {
    expect(attributeRunFailure({ runId: 'run-1', status })?.cause).toBe(cause);
  });

  it('中止带上是谁掐的，与日志里那个字段一字不差', () => {
    expect(
      attributeRunFailure({ runId: 'run-1', status: 'interrupted', interruptedBy: 'user' }),
    ).toEqual({ runId: 'run-1', cause: 'interrupted', interruptedBy: 'user' });
  });

  it('成功的运行不产生任何归因', () => {
    expect(attributeRunFailure({ runId: 'run-1', status: 'ok' })).toBe(undefined);
  });
});

/**
 * 喂进来的是这一段**所有**失败工具码，`command-failed` / `timeout` 这些
 * `ran-and-failed` 的也在里面。挑错一个的后果不是"少说了点什么"，
 * 而是把一个与整轮终止毫无关系的码摆在"这就是原因"的位置上——那种错误看着毫无破绽。
 */
describe('从一堆工具码里挑出让整轮停下来的那一个', () => {
  it.each([
    [['launch-failed', 'command-failed']],
    [['command-failed', 'launch-failed']],
    [['timeout', 'command-failed', 'launch-failed']],
  ])('段内还有别的失败时（%j），认的是那个 never-ran 的码', (toolErrorCodes) => {
    const attribution = attributeRunFailure({
      status: 'error',
      errorCode: 'TOOL_EXECUTION_IMPOSSIBLE',
      toolErrorCodes,
    });

    expect([attribution?.cause, attribution?.toolErrorCode]).toEqual([
      'tool-launch-failed',
      'launch-failed',
    ]);
  });

  /**
   * **一个都认不出时宁可什么都不说。**
   *
   * 这一段里既有认不出的码，也有 `command-failed` 这种明摆着"命令真跑了"的码，
   * 而循环是因为一个 never-ran 才终止的。本端够不到 core 那张分类表的运行时值，
   * 分不出剩下哪个是新版本写的 never-ran——那就一个都别带出去。
   * 随手挑一个的下场是措辞那一半印出「收到的是 command-failed」，指着一个无关的码说
   * "这就是原因"。
   */
  it('没有一个码属于 never-ran 家族时，不拿别的码充数', () => {
    expect(
      attributeRunFailure({
        runId: 'run-1',
        status: 'error',
        errorCode: 'TOOL_EXECUTION_IMPOSSIBLE',
        toolErrorCodes: ['some-future-tool-code', 'command-failed'],
      }),
    ).toEqual({
      runId: 'run-1',
      cause: 'tool-execution-impossible',
      failureClass: 'never-ran',
      runErrorCode: 'TOOL_EXECUTION_IMPOSSIBLE',
    });
  });
});

describe('认不出就说认不出', () => {
  /**
   * 与 `UNKNOWN_STOP_NOTICE_CODE` 同一条规矩：**严格性体现在如实报告收到了什么，
   * 而不是拒绝继续**。认不出的运行错误码照样出一条归因，根因是「认不出」，
   * 收到的那个字符串原样带回去——少了它，宿主除了重跑一遍别无排查手段。
   */
  it('运行错误码不在表里：报「认不出」，并原样带回收到的码', () => {
    expect(
      attributeRunFailure({ runId: 'run-1', status: 'error', errorCode: 'SOME_FUTURE_LOOP_CODE' }),
    ).toEqual({
      runId: 'run-1',
      cause: 'unrecognized-run-error',
      runErrorCode: 'SOME_FUTURE_LOOP_CODE',
    });
  });

  it('认不出的运行错误码不许被猜成任何一个已知根因', () => {
    expect(
      attributeRunFailure({
        runId: 'run-1',
        status: 'error',
        errorCode: 'SOME_FUTURE_LOOP_CODE',
        toolErrorCodes: ['launch-failed'],
      })?.cause,
    ).toBe('unrecognized-run-error');
  });

  /**
   * `TOOL_EXECUTION_IMPOSSIBLE` 而一条工具码都没有：分类照给（那是循环自己落的），
   * 但**不许凭空补一个工具码**。
   */
  it('一条工具码都没有时，分类照给，工具码字段整个缺席', () => {
    expect(
      attributeRunFailure({
        runId: 'run-1',
        status: 'error',
        errorCode: 'TOOL_EXECUTION_IMPOSSIBLE',
        toolErrorCodes: [],
      }),
    ).toEqual({
      runId: 'run-1',
      cause: 'tool-execution-impossible',
      failureClass: 'never-ran',
      runErrorCode: 'TOOL_EXECUTION_IMPOSSIBLE',
    });
  });

  /**
   * 失败了却一个错误码都没落下（老日志，或收场记录写漏了一半）。
   * 这与「认不出这个码」是两件事：一个是收到了看不懂的东西，一个是什么都没收到。
   */
  it('失败却没有错误码：报「没记下来」，与「认不出」分开', () => {
    expect(attributeRunFailure({ runId: 'run-1', status: 'error' })).toEqual({
      runId: 'run-1',
      cause: 'unrecorded-run-error',
    });
  });
});

describe('判定的入口是纯的', () => {
  /**
   * `attributeRunFailure` 只吃已经拆好的那几样东西，因此宿主拿 `inspectRun` 的
   * `RunDetail` 直接喂进来就行，不必再走一遍日志——**也正因如此，它够不到任何一句人话**。
   */
  it('直接喂一次运行的收场事实，不经过日志也归得出来', () => {
    expect(
      attributeRunFailure({
        status: 'error',
        errorCode: 'TOOL_EXECUTION_IMPOSSIBLE',
        toolErrorCodes: ['sandbox-unavailable'],
      }),
    ).toEqual({
      cause: 'sandbox-unavailable',
      failureClass: 'never-ran',
      runErrorCode: 'TOOL_EXECUTION_IMPOSSIBLE',
      toolErrorCode: 'sandbox-unavailable',
    });
  });

  /** 工具码那一项**整个缺席**是合法形态：`RunDetail` 里一次失败调用都没有时就是这样。 */
  it('不给工具码这个字段时照样归得出来，且不凭空补一个码', () => {
    expect(
      attributeRunFailure({ status: 'error', errorCode: 'TOOL_EXECUTION_IMPOSSIBLE' }),
    ).toEqual({
      cause: 'tool-execution-impossible',
      failureClass: 'never-ran',
      runErrorCode: 'TOOL_EXECUTION_IMPOSSIBLE',
    });
  });

  it('根因清单里没有重复项——重复会让措辞表少一格而不报错', () => {
    expect(new Set(FAILURE_CAUSES).size).toBe(FAILURE_CAUSES.length);
  });
});
