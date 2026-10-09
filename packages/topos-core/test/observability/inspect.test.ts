import { describe, expect, it } from 'vitest';

import { inspectRun } from '@/observability/inspect';
import type { ChildSessionLog } from '@/observability/types';

import {
  assistantMessage,
  at,
  attestation,
  log,
  runModel,
  runSettled,
  subagentReport,
  toolCall,
  toolResult,
  turnEnded,
  turnStarted,
  usage,
  userMessage,
} from './log-fixture';

/** 一份跑完了、烧了 token 的子会话日志。 */
function childLog(runId: string, inputTokens: number, outputTokens: number) {
  return log(
    runModel(runId, 'gpt-5-mini'),
    turnStarted(at('2026-03-01T10:01:00Z')),
    assistantMessage({ toolCalls: [toolCall('x1', 'Read')] }),
    toolResult({ callId: 'x1', name: 'Read' }),
    turnEnded(at('2026-03-01T10:02:00Z')),
    runSettled({ runId, usage: usage({ inputTokens, outputTokens }) }),
  );
}

/** 一份跑到一半被掐掉的子会话：有活动，但一条 `run.settled` 都没有。 */
function unsettledChildLog(runId: string) {
  return log(
    runModel(runId, 'gpt-5-mini'),
    turnStarted(at('2026-03-01T10:01:00Z')),
    assistantMessage({ toolCalls: [toolCall('y1', 'Read')] }),
  );
}

describe('inspectRun：一次运行的明细', () => {
  const records = log(
    userMessage('上一次运行留下的话'),
    runModel('r1', 'gpt-5', 'profile-a'),
    turnStarted(at('2026-03-01T10:00:00Z')),
    assistantMessage({ toolCalls: [toolCall('c1', 'Bash'), toolCall('c2', 'Read')] }),
    toolResult({ callId: 'c1', name: 'Bash', isError: true, code: 'launch-failed' }),
    toolResult({ callId: 'c2', name: 'Read' }),
    turnEnded(at('2026-03-01T10:03:00Z')),
    turnStarted(at('2026-03-01T10:04:00Z')),
    assistantMessage({ toolCalls: [toolCall('c3', 'Write')] }),
    // c3 没有结果：运行在工具跑完之前就收场了。
    runSettled({
      runId: 'r1',
      status: 'error',
      errorCode: 'tool.never-ran',
      steps: 4,
      usage: usage({ inputTokens: 900, outputTokens: 120, cacheReadTokens: 30 }),
    }),
    // 收场之后的事件不属于这次运行。
    userMessage('下一次运行的话'),
  );

  it('取出工具调用序列、轮次数、token 与失败点', () => {
    const detail = inspectRun({ records }, 'r1');

    expect(detail?.model).toBe('gpt-5');
    expect(detail?.profileId).toBe('profile-a');
    expect(detail?.turns).toBe(2);
    expect(detail?.steps).toBe(4);
    expect(detail?.status).toBe('error');
    expect(detail?.errorCode).toBe('tool.never-ran');
    expect(detail?.toolCalls.map((call) => [call.name, call.outcome, call.code])).toEqual([
      ['Bash', 'error', 'launch-failed'],
      ['Read', 'ok', undefined],
      ['Write', undefined, undefined],
    ]);
    expect(detail?.ownTokens).toEqual({
      runs: 1,
      inputTokens: 900,
      outputTokens: 120,
      cacheReadTokens: 30,
      cacheWriteTokens: 0,
    });
    expect(detail?.warnings).toEqual([]);
  });

  it('段外的事件一条都不算进来', () => {
    const detail = inspectRun({ records }, 'r1');

    // 段前段后各有一条 user.message，它们不该把轮次或工具带进来。
    expect(detail?.toolCalls).toHaveLength(3);
    expect(detail?.turns).toBe(2);
  });

  it('日志里根本没有这个 runId 时回 undefined，而不是一份空明细', () => {
    expect(inspectRun({ records }, 'r-never-existed')).toBeUndefined();
  });
});

describe('inspectRun：老日志（没有 run.settled）', () => {
  const records = log(
    runModel('r1', 'gpt-5'),
    turnStarted(at('2026-01-05T10:00:00Z')),
    assistantMessage({ toolCalls: [toolCall('c1', 'Bash')] }),
    toolResult({ callId: 'c1', name: 'Bash' }),
    turnEnded(at('2026-01-05T10:01:00Z')),
  );

  it('不炸，工具序列与轮次照样取得出来', () => {
    const detail = inspectRun({ records }, 'r1');

    expect(detail?.turns).toBe(1);
    expect(detail?.toolCalls.map((call) => call.name)).toEqual(['Bash']);
    expect(detail?.status).toBeUndefined();
  });

  it('token 那一栏如实报「没有数据」——字段缺席，不是一堆 0', () => {
    const detail = inspectRun({ records }, 'r1');

    expect(detail?.ownTokens).toBeUndefined();
    expect(detail?.totalTokens).toBeUndefined();
    expect(detail?.warnings).toEqual([{ issue: 'unsettled', seq: 1 }]);
  });
});

describe('inspectRun：同一会话至多一次运行这条不变式（design D3）', () => {
  it('同一个 runId 开了两次时只取最近一段，并把「重开过」报出来', () => {
    const records = log(
      runModel('r1', 'gpt-5'),
      turnStarted(at('2026-03-01T10:00:00Z')),
      assistantMessage({ toolCalls: [toolCall('old', 'Bash')] }),
      // 上一段没有配对的 run.settled 就又开了一次。
      runModel('r1', 'gpt-5'),
      turnStarted(at('2026-03-01T11:00:00Z')),
      assistantMessage({ toolCalls: [toolCall('new', 'Read')] }),
      runSettled({ runId: 'r1', usage: usage({ inputTokens: 10 }) }),
    );

    const detail = inspectRun({ records }, 'r1');

    // 只取最近一段：旧那一段的工具调用与轮次**不许混进来**。
    expect(detail?.toolCalls.map((call) => call.callId)).toEqual(['new']);
    expect(detail?.turns).toBe(1);
    expect(detail?.warnings).toEqual([{ issue: 'reopened', seq: 4 }]);
  });

  it('段内插进别的 runId 的未闭合运行时，数字照给但必须报出「重叠」', () => {
    const records = log(
      runModel('r1', 'gpt-5'),
      turnStarted(at('2026-03-01T10:00:00Z')),
      assistantMessage({ toolCalls: [toolCall('c1', 'Bash')] }),
      // 并发：r2 开起来的时候 r1 还没收场。
      runModel('r2', 'gpt-5'),
      assistantMessage({ toolCalls: [toolCall('c2', 'Read')] }),
      runSettled({ runId: 'r1', usage: usage({ inputTokens: 10 }) }),
    );

    const detail = inspectRun({ records }, 'r1');

    expect(detail?.warnings).toEqual([{ issue: 'overlapping', seq: 4, otherRunId: 'r2' }]);
    // 报出来了，所以这个数字是**有标注的**，不是一个默默混起来的数字。
    expect(detail?.toolCalls.map((call) => call.callId)).toEqual(['c1', 'c2']);
  });

  it('两次运行首尾相接（前一次已收场）不算重叠', () => {
    const records = log(
      runModel('r1', 'gpt-5'),
      assistantMessage({ toolCalls: [toolCall('c1', 'Bash')] }),
      runSettled({ runId: 'r1' }),
      runModel('r2', 'gpt-5'),
      assistantMessage({ toolCalls: [toolCall('c2', 'Read')] }),
      runSettled({ runId: 'r2' }),
    );

    expect(inspectRun({ records }, 'r1')?.warnings).toEqual([]);
    expect(inspectRun({ records }, 'r2')?.warnings).toEqual([]);
    expect(inspectRun({ records }, 'r2')?.toolCalls.map((call) => call.callId)).toEqual(['c2']);
  });
});

describe('inspectRun：token 递归汇总子会话（design D4）', () => {
  const parent = log(
    runModel('r1', 'gpt-5'),
    turnStarted(at('2026-03-01T10:00:00Z')),
    assistantMessage({ toolCalls: [toolCall('c1', 'subagent_start')] }),
    toolResult({ callId: 'c1', name: 'subagent_start' }),
    subagentReport({ subagentId: 'sub-a', expert: 'researcher' }),
    subagentReport({ subagentId: 'sub-b', expert: 'reviewer' }),
    turnEnded(at('2026-03-01T10:10:00Z')),
    runSettled({ runId: 'r1', usage: usage({ inputTokens: 100, outputTokens: 20 }) }),
  );

  const children: readonly ChildSessionLog[] = [
    { sessionId: 's--sub-sub-a', localId: 'sub-a', records: childLog('cr1', 700, 60) },
    {
      sessionId: 's--sub-sub-b',
      localId: 'sub-b',
      records: childLog('cr2', 300, 40),
      // 子代理自己又派了一个出去：递归，层数不限。
      children: [
        { sessionId: 's--sub-sub-b--sub-c', localId: 'sub-c', records: childLog('cr3', 50, 5) },
      ],
    },
  ];

  it('「自己烧的」与「含派出去的」两个数字都给，且不相等', () => {
    const detail = inspectRun({ records: parent, children }, 'r1');

    expect(detail?.ownTokens).toEqual({
      runs: 1,
      inputTokens: 100,
      outputTokens: 20,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    });
    expect(detail?.totalTokens).toEqual({
      runs: 4,
      inputTokens: 1150,
      outputTokens: 125,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    });
    // 相等就说明汇总根本没生效——派了三个专家出去的那一轮，大头全在子会话里。
    expect(detail?.totalTokens).not.toEqual(detail?.ownTokens);
  });

  it('子会话逐份列出来，孙子挂在儿子下面', () => {
    const detail = inspectRun({ records: parent, children }, 'r1');

    expect(detail?.children.map((child) => [child.sessionId, child.attribution])).toEqual([
      ['s--sub-sub-a', 'attested'],
      ['s--sub-sub-b', 'attested'],
    ]);
    // 「自己烧的」与「含派出去的」在每一层都分开给：子代理 b 自己烧 300，孙子又烧了 50。
    expect(detail?.children[1]?.ownTokens?.inputTokens).toBe(300);
    expect(detail?.children[1]?.totalTokens?.inputTokens).toBe(350);
    expect(detail?.children[1]?.children.map((child) => child.sessionId)).toEqual([
      's--sub-sub-b--sub-c',
    ]);
  });

  it('别的运行派出去的子会话不算在这次头上', () => {
    const twoRuns = log(
      runModel('r1', 'gpt-5'),
      subagentReport({ subagentId: 'sub-a' }),
      runSettled({ runId: 'r1', usage: usage({ inputTokens: 100 }) }),
      runModel('r2', 'gpt-5'),
      subagentReport({ subagentId: 'sub-b' }),
      runSettled({ runId: 'r2', usage: usage({ inputTokens: 100 }) }),
    );
    const both: readonly ChildSessionLog[] = [
      { sessionId: 's--sub-sub-a', localId: 'sub-a', records: childLog('cr1', 700, 0) },
      { sessionId: 's--sub-sub-b', localId: 'sub-b', records: childLog('cr2', 9, 0) },
    ];

    expect(inspectRun({ records: twoRuns, children: both }, 'r1')?.totalTokens?.inputTokens).toBe(
      800,
    );
    expect(inspectRun({ records: twoRuns, children: both }, 'r2')?.totalTokens?.inputTokens).toBe(
      109,
    );
  });

  it('调用方没给 localId 的子会话按「调用方担保」归属——成员那一路只能这样', () => {
    const detail = inspectRun(
      {
        records: parent,
        children: [{ sessionId: 's--member-writer.w1', records: childLog('mr1', 400, 0) }],
      },
      'r1',
    );

    expect(detail?.children.map((child) => child.attribution)).toEqual(['caller']);
    expect(detail?.totalTokens?.inputTokens).toBe(500);
  });

  it('父运行没记账但子会话记了账时，「含派出去的」照给，「自己烧的」仍然缺席', () => {
    const oldParent = log(runModel('r1', 'gpt-5'), subagentReport({ subagentId: 'sub-a' }));
    const detail = inspectRun(
      {
        records: oldParent,
        children: [
          { sessionId: 's--sub-sub-a', localId: 'sub-a', records: childLog('cr1', 700, 60) },
        ],
      },
      'r1',
    );

    expect(detail?.ownTokens).toBeUndefined();
    expect(detail?.totalTokens).toEqual({
      runs: 1,
      inputTokens: 700,
      outputTokens: 60,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    });
  });
});

/*
 * 子会话缺记账（design D8）。
 *
 * 触发这一档的场景一个都不遥远：子代理跑到一半被掐、子会话日志读不出来、成员会话的
 * `run.settled` 落盘失败。合计里那个孩子按零参与，于是「含派出去的」是个**下界**——
 * 不标出来的话，界面上就成了「我派了三个专家出去，他们一个 token 都没烧」。
 */
describe('inspectRun：子会话缺记账（design D8）', () => {
  const parent = log(
    runModel('r1', 'gpt-5'),
    subagentReport({ subagentId: 'sub-a' }),
    subagentReport({ subagentId: 'sub-b' }),
    runSettled({ runId: 'r1', usage: usage({ inputTokens: 100 }) }),
  );

  function detailWith(children: readonly ChildSessionLog[]) {
    return inspectRun({ records: parent, children }, 'r1');
  }

  it('缺记账的孩子两个数字都缺席——「没有数据」不是 0', () => {
    const detail = detailWith([
      { sessionId: 's--sub-sub-a', localId: 'sub-a', records: unsettledChildLog('cr1') },
    ]);

    expect(detail?.children[0]?.ownTokens).toBeUndefined();
    expect(detail?.children[0]?.totalTokens).toBeUndefined();
  });

  it('把缺记账的孩子按零算进合计时，必须把这件事报出来', () => {
    const detail = detailWith([
      { sessionId: 's--sub-sub-a', localId: 'sub-a', records: unsettledChildLog('cr1') },
      { sessionId: 's--sub-sub-b', localId: 'sub-b', records: childLog('cr2', 300, 40) },
    ]);

    // 合计照给（一个孩子出问题不该把整个数字弄没），但它是有标注的。
    expect(detail?.totalTokens?.inputTokens).toBe(400);
    expect(detail?.warnings).toEqual([
      { issue: 'child-unsettled', seq: 1, sessionId: 's--sub-sub-a' },
    ]);
  });

  it('孙子辈缺记账一样要报——它同样被按零算进了合计', () => {
    const detail = detailWith([
      {
        sessionId: 's--sub-sub-b',
        localId: 'sub-b',
        records: childLog('cr2', 300, 40),
        children: [
          {
            sessionId: 's--sub-sub-b--sub-c',
            localId: 'sub-c',
            records: unsettledChildLog('cr3'),
          },
        ],
      },
    ]);

    expect(detail?.warnings.map((warning) => warning.sessionId)).toEqual(['s--sub-sub-b--sub-c']);
  });

  /*
   * 判据是**自己那份**记没记账，不是整棵子树。
   *
   * 一个自己没记上账、但派出去的孙子记上了的孩子，`totalTokens` 是有的（孙子的），
   * 缺的是它自己那一份——合计照样短了一截。按 `totalTokens` 判就漏掉这一类。
   */
  it('孩子自己缺记账、孙子记上了，照样要报', () => {
    const detail = detailWith([
      {
        sessionId: 's--sub-sub-a',
        localId: 'sub-a',
        records: unsettledChildLog('cr1'),
        children: [
          {
            sessionId: 's--sub-sub-a--sub-d',
            localId: 'sub-d',
            records: childLog('cr4', 20, 5),
          },
        ],
      },
    ]);

    expect(detail?.children[0]?.ownTokens).toBeUndefined();
    expect(detail?.children[0]?.totalTokens?.inputTokens).toBe(20);
    expect(detail?.warnings).toEqual([
      { issue: 'child-unsettled', seq: 1, sessionId: 's--sub-sub-a' },
    ]);
  });

  it('整棵子树都记上了账时一条都不报——否则这条告警常亮，等于没有', () => {
    const detail = detailWith([
      { sessionId: 's--sub-sub-a', localId: 'sub-a', records: childLog('cr1', 700, 60) },
      { sessionId: 's--sub-sub-b', localId: 'sub-b', records: childLog('cr2', 300, 40) },
    ]);

    expect(detail?.warnings).toEqual([]);
  });

  it('不算在这次运行头上的子会话缺记账也不报——它本来就不在这个合计里', () => {
    const detail = detailWith([
      { sessionId: 's--sub-sub-z', localId: 'sub-z', records: unsettledChildLog('cr9') },
    ]);

    expect(detail?.children).toEqual([]);
    expect(detail?.warnings).toEqual([]);
  });
});

describe('inspectRun：作证按完整派生会话标识对（U11）', () => {
  const children: readonly ChildSessionLog[] = [
    { sessionId: 's--fix-a', localId: 'a', records: childLog('cr1', 700, 0) },
    { sessionId: 's--fix-b', localId: 'b', records: childLog('cr2', 9, 0) },
  ];

  it('扩展事件的作证把那条派生会话算进写它的那一段运行', () => {
    const records = log(
      runModel('r1', 'gpt-5'),
      attestation('s--fix-a'),
      runSettled({ runId: 'r1', usage: usage({ inputTokens: 100 }) }),
      runModel('r2', 'gpt-5'),
      attestation('s--fix-b'),
      runSettled({ runId: 'r2', usage: usage({ inputTokens: 100 }) }),
    );

    const first = inspectRun({ records, children }, 'r1');
    expect(first?.children.map((child) => [child.sessionId, child.attribution])).toEqual([
      ['s--fix-a', 'attested'],
    ]);
    expect(first?.totalTokens?.inputTokens).toBe(800);
    expect(inspectRun({ records, children }, 'r2')?.totalTokens?.inputTokens).toBe(109);
  });

  it('本地标识相同但不是这条会话的作证不算——按整条标识对，不按本地标识', () => {
    const records = log(
      runModel('r1', 'gpt-5'),
      attestation('s--other-a'),
      runSettled({ runId: 'r1', usage: usage({ inputTokens: 100 }) }),
    );

    expect(inspectRun({ records, children }, 'r1')?.children).toEqual([]);
  });
});
