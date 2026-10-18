/**
 * inspect 的**派生那一层**：`RunDetail` → 诊断页要的形状，外加失败归因。
 *
 * 两条设计裁决钉在这里：
 *
 *  - **D4**：`自己烧的` 与 `含派出去的` 是两个数字，合并即红。只给后者的话，
 *    "这一轮我自己没干什么、全是派生运行在跑"这个真实且重要的判断就做不出来了。
 *  - **§10.3**：归因吃的是 `RunDetail`，不是让 `@topos/doctor` 再扫一遍日志——
 *    它自己那一遍不识别运行交错，而那套判定在 core，两处各写一遍正是本 change
 *    一直在防的事。
 */
import { describe, expect, it } from 'vitest';

import type { RunDetail, TokenTotals } from '@topos/core/observability';

import { adviceOf, runInspectViewOf } from '@/features/diagnostics/model/run-inspect-view.js';

function tokens(patch: Partial<TokenTotals>): TokenTotals {
  return {
    runs: 1,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    ...patch,
  };
}

function detailOf(patch: Partial<RunDetail>): RunDetail {
  return { runId: 'r1', turns: 1, toolCalls: [], children: [], warnings: [], ...patch };
}

describe('运行明细的派生', () => {
  /**
   * **D4**：两个数字都要在，而且要分得开。
   *
   * 这一条的现实形态：派了三个专家出去的那一轮，自己只烧了几百 token，大头全在
   * 子会话里。只报总数的话看不出"我自己没干什么"，只报自己的那个数字本身在骗人。
   */
  it('自己烧的与含派出去的分开给，差额就是派出去的那部分', () => {
    const view = runInspectViewOf(
      detailOf({
        ownTokens: tokens({ inputTokens: 300, outputTokens: 100 }),
        totalTokens: tokens({ runs: 4, inputTokens: 9_000, outputTokens: 1_000 }),
      }),
    );

    expect([view.ownTotal, view.grandTotal, view.delegatedTotal]).toEqual([400, 10_000, 9_600]);
  });

  /**
   * 没有记账时**两个字段整个缺席**（design D8 的同一条）：一堆 0 是在断言"没烧过"，
   * 而事实是"当时没记下来"。
   */
  it('老日志上两个 token 数字整个缺席，不是一堆 0', () => {
    const view = runInspectViewOf(detailOf({ warnings: [{ issue: 'unsettled', seq: 7 }] }));

    expect([view.ownTotal, view.grandTotal, view.delegatedTotal]).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
  });

  it('归因认不出的告警原样带出来，供人跳回现场', () => {
    const view = runInspectViewOf(
      detailOf({ warnings: [{ issue: 'overlapping', seq: 12, otherRunId: 'r9' }] }),
    );

    expect(view.warnings).toEqual([{ issue: 'overlapping', seq: 12, otherRunId: 'r9' }]);
  });

  it('工具调用序列原样带出来，并按名字排出一份排行', () => {
    const view = runInspectViewOf(
      detailOf({
        toolCalls: [
          { callId: 'c1', name: 'Bash', seq: 2, outcome: 'error', code: 'launch-failed' },
          { callId: 'c2', name: 'Read', seq: 3, outcome: 'ok' },
          { callId: 'c3', name: 'Bash', seq: 4, outcome: 'ok' },
        ],
      }),
    );

    expect([
      view.toolCalls.length,
      view.toolRank.map((entry) => [entry.name, entry.count]),
    ]).toEqual([
      3,
      [
        ['Bash', 2],
        ['Read', 1],
      ],
    ]);
  });

  /**
   * **§10.3**：归因走 `RunDetail`，工具错误码从这一段的调用序列里取。
   *
   * 判据落在"归因认出了那个工具码"上：让归因自己去扫日志的话，这一段的边界由它
   * 另一套更简单的语义决定，交错时会归到别的运行头上。
   */
  it('把这一段的工具错误码喂给归因，认得出是进程没起来', () => {
    const view = runInspectViewOf(
      detailOf({
        status: 'error',
        errorCode: 'TOOL_EXECUTION_IMPOSSIBLE',
        toolCalls: [
          { callId: 'c1', name: 'Bash', seq: 2, outcome: 'error', code: 'launch-failed' },
        ],
      }),
    );

    expect([view.advice?.cause, view.advice?.toolErrorCode]).toEqual([
      'tool-launch-failed',
      'launch-failed',
    ]);
  });

  it('好好收场的运行没有归因可言', () => {
    const view = runInspectViewOf(detailOf({ status: 'ok', ownTokens: tokens({}) }));

    expect(view.advice).toBeUndefined();
  });

  it('还没收场的运行不硬给一个归因', () => {
    const view = runInspectViewOf(detailOf({ warnings: [{ issue: 'unsettled', seq: 1 }] }));

    expect(view.advice).toBeUndefined();
  });
});

describe('失败的下一步', () => {
  /**
   * **§10.2**：沙箱那一类的措辞**复用宿主的 `sandboxRemedyOf`，不重写**。
   *
   * 判据是"宿主给的那段话原样出现在下一步里"——写成断言里的字面量就成了第二份
   * 措辞，而两份措辞会各自漂移（`sandbox-remedy.ts` 自己的注释警告的正是这个）。
   */
  it('本机没有沙箱后端时，把宿主给的那段平台说明接上去', () => {
    const remedy = '（这台机器上该装什么，由宿主按平台说了算）';

    const advice = adviceOf(
      {
        status: 'error',
        errorCode: 'TOOL_EXECUTION_IMPOSSIBLE',
        toolErrorCodes: ['sandbox-unavailable'],
      },
      remedy,
    );

    expect([advice?.cause, advice?.next.includes(remedy)]).toEqual(['sandbox-unavailable', true]);
  });

  /**
   * 宿主没带那段话时**不编一句**：编出来的多半是另一个平台的做法，而用户会照做。
   */
  it('宿主没给那段说明时，下一步里不留空条目', () => {
    const advice = adviceOf(
      {
        status: 'error',
        errorCode: 'TOOL_EXECUTION_IMPOSSIBLE',
        toolErrorCodes: ['sandbox-unavailable'],
      },
      '',
    );

    expect(advice?.next.filter((line) => line.trim() === '')).toEqual([]);
  });

  /**
   * 不需要平台那段话的根因**不许把它接上去**：一条"模型调用失败"后面跟一段讲沙箱的
   * 话，会把人引到一个与症状无关的地方。
   */
  it('与沙箱无关的根因不接那段平台说明', () => {
    const remedy = '（平台相关的那段话）';

    const advice = adviceOf({ status: 'error', errorCode: 'MODEL_CALL_FAILED' }, remedy);

    expect([advice?.cause, advice?.next.includes(remedy)]).toEqual(['model-call-failed', false]);
  });

  it('认不出的运行错误码原样带回，不猜一个像的', () => {
    const advice = adviceOf({ status: 'error', errorCode: 'WAT_IS_THIS' }, '');

    expect([advice?.cause, advice?.runErrorCode]).toEqual([
      'unrecognized-run-error',
      'WAT_IS_THIS',
    ]);
  });

  it('被掐掉的运行说得出是谁掐的', () => {
    const advice = adviceOf({ status: 'interrupted', interruptedBy: '会话被归档' }, '');

    expect([advice?.cause, advice?.interruptedBy]).toEqual(['interrupted', '会话被归档']);
  });
});
