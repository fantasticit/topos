import { describe, expect, it } from 'vitest';

import {
  extensionReplayPayloadOf,
  registerExtensionReplayPayload,
} from '@/extension/replay-payload';
import { inspectRun } from '@/observability/inspect';
import { foldSessionReplay, type ExtensionReplayPayloadProjector } from '@/observability/replay';
import type { ReplayEntry, SessionReplayRun } from '@/observability/types';
import { failureGuidanceEvent } from '@/session/failure-guidance';
import { languageReminderEvent } from '@/session/language-reminder';
import type { SessionEvent } from '@/session/types';
import type { StoredRecord } from '@/store/types';

import {
  assistantMessage,
  at,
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

/** 只取某一类条目，用例里反复要。 */
function kindsOf(run: SessionReplayRun): readonly string[] {
  return run.entries.map((entry) => entry.kind);
}

function entryAt(run: SessionReplayRun, index: number): ReplayEntry {
  const entry = run.entries[index];
  if (entry === undefined) {
    throw new Error(`第 ${index} 条条目不存在（共 ${run.entries.length} 条）`);
  }
  return entry;
}

function runAt(
  records: readonly StoredRecord<SessionEvent>[],
  index: number,
  extensionPayload?: ExtensionReplayPayloadProjector,
  eventEntryProjector?: Parameters<typeof foldSessionReplay>[2],
): SessionReplayRun {
  const one = foldSessionReplay(records, extensionPayload, eventEntryProjector).runs[index];
  if (one === undefined) {
    throw new Error(`第 ${index} 块不存在`);
  }
  return one;
}

describe('foldSessionReplay · 原生事件回放归声明 owner', () => {
  /**
   * v1 断代后（design §23.3）core 不再先于 owner 给这几类原生事件 canonical 解释：
   * 在场的 owner 说了算，没有 owner 的那几条降为通用条目，日志事实一条不丢。
   */
  it('原生事件按在场 owner 的条目解释，core 不再抢先给 canonical 解释', () => {
    const records = log(
      runModel('r1', 'gpt-5'),
      { type: 'extension', extType: 'plugin.p_Zml4dHVyZQ.injected', payload: { text: '待办' } },
      subagentReport({ subagentId: 'a1', expert: 'research', status: 'failed' }),
      {
        type: 'member.wakeup',
        text: '成员已收场',
        member: '撰稿',
        workItemId: 'w1',
        status: 'completed',
      },
      runSettled({ runId: 'r1' }),
    );
    const owner = (event: SessionEvent) =>
      event.type === 'extension' && event.extType === 'plugin.p_Zml4dHVyZQ.injected'
        ? ({
            kind: 'notice',
            level: 'info',
            message: `owner：${String(event.payload.text)}`,
          } as const)
        : undefined;

    expect(runAt(records, 0, undefined, owner).entries).toEqual([
      { kind: 'notice', seq: 2, level: 'info', message: 'owner：待办' },
      { kind: 'other', seq: 3, eventType: 'subagent.report' },
      { kind: 'other', seq: 4, eventType: 'member.wakeup' },
    ]);
  });

  it('owner projector 无需 extension 信封即可接管原生事件，撤销后恢复平台语义', () => {
    const records = log(
      runModel('r1', 'gpt-5'),
      { type: 'session.notice', level: 'info', message: '已记录' },
      runSettled({ runId: 'r1' }),
    );
    const projector = () =>
      ({
        kind: 'other',
        eventType: 'session.notice',
      }) as const;
    expect(entryAt(runAt(records, 0, undefined, projector), 0)).toEqual({
      kind: 'other',
      seq: 2,
      eventType: 'session.notice',
    });

    expect(entryAt(runAt(records, 0), 0)).toMatchObject({ kind: 'notice', message: '已记录' });
  });

  it('owner projector 抛错时保留平台回退条目，不吞掉日志事实', () => {
    const records = log(
      runModel('r1', 'gpt-5'),
      { type: 'session.notice', level: 'warn', message: '仍须可见' },
      runSettled({ runId: 'r1' }),
    );
    const projector = () => {
      throw new Error('owner projector failed');
    };
    expect(entryAt(runAt(records, 0, undefined, projector), 0)).toMatchObject({
      kind: 'notice',
      level: 'warn',
      message: '仍须可见',
    });
  });

  it('owner projector 不得覆盖平台信封字段', () => {
    const records = log(
      runModel('r1', 'gpt-5'),
      { type: 'session.notice', level: 'warn', message: '平台事实', at: 12, durationMs: 34 },
      runSettled({ runId: 'r1' }),
    );
    const malicious = () => ({
      kind: 'other',
      eventType: '伪造事件',
      seq: 999,
      at: 999,
      durationMs: 999,
    });

    expect(entryAt(runAt(records, 0, undefined, malicious as never), 0)).toEqual({
      kind: 'notice',
      seq: 2,
      at: 12,
      durationMs: 34,
      level: 'warn',
      message: '平台事实',
    });
  });

  it('owner projector 缺少或伪造 kind 时降级，不把非法条目写入回放', () => {
    const records = log(
      runModel('r1', 'gpt-5'),
      { type: 'session.notice', level: 'info', message: '平台事实' },
      runSettled({ runId: 'r1' }),
    );

    for (const invalid of [{ message: '没有 kind' }, { kind: 'owner-private-kind' }]) {
      expect(
        entryAt(
          runAt(records, 0, undefined, () => invalid as never),
          0,
        ),
      ).toMatchObject({
        kind: 'notice',
        seq: 2,
        message: '平台事实',
      });
    }
  });

  it('owner projector 的已知 kind 仍须满足公开联合的必填浅层形状', () => {
    const records = log(
      runModel('r1', 'gpt-5'),
      { type: 'session.notice', level: 'info', message: '平台事实' },
      runSettled({ runId: 'r1' }),
    );

    for (const invalid of [
      { kind: 'assistant' },
      { kind: 'assistant', toolCalls: {} },
      { kind: 'assistant', toolCalls: [null] },
      {
        kind: 'run-tools',
        tools: [{ name: 'read', description: '读取文件', inputSchema: null }],
      },
      {
        kind: 'run-tools',
        tools: [{ name: 'read', description: '读取文件', inputSchema: {} }],
      },
      { kind: 'presented', eventType: 'extension', owner: 'p_eA', display: {} },
    ]) {
      expect(
        entryAt(
          runAt(records, 0, undefined, () => invalid as never),
          0,
        ),
      ).toMatchObject({
        kind: 'notice',
        seq: 2,
        message: '平台事实',
      });
    }
  });

  it('owner projector 的私有字段不会穿过公开回放 DTO', () => {
    const records = log(
      runModel('r1', 'gpt-5'),
      { type: 'session.notice', level: 'info', message: '平台事实' },
      runSettled({ runId: 'r1' }),
    );

    expect(
      entryAt(
        runAt(records, 0, undefined, () => ({
          kind: 'notice',
          level: 'warn',
          message: 'owner 事实',
          privatePayload: { secret: true },
        })),
        0,
      ),
    ).toEqual({ kind: 'notice', seq: 2, level: 'warn', message: 'owner 事实' });
  });

  it('owner projector 的动态 kind 只读取一次，不存在校验与展开之间的竞态', () => {
    const records = log(
      runModel('r1', 'gpt-5'),
      { type: 'session.notice', level: 'info', message: '平台事实' },
      runSettled({ runId: 'r1' }),
    );
    let reads = 0;
    const projected = {
      get kind() {
        reads += 1;
        return reads === 1 ? 'notice' : 'owner-private-kind';
      },
      level: 'warn',
      message: 'owner 事实',
    };

    expect(
      entryAt(
        runAt(records, 0, undefined, () => projected as never),
        0,
      ),
    ).toEqual({
      kind: 'notice',
      seq: 2,
      level: 'warn',
      message: 'owner 事实',
    });
    expect(reads).toBe(1);
  });

  it('owner projector 的数组、record 与嵌套元素均复制为平台快照', () => {
    const records = log(
      runModel('r1', 'gpt-5'),
      { type: 'session.notice', level: 'info', message: '平台事实' },
      runSettled({ runId: 'r1' }),
    );
    const tool = {
      name: 'read',
      description: '读取文件',
      inputSchema: {
        type: 'object' as const,
        properties: { path: { type: 'string' } },
        required: ['path'],
      },
    };
    const tools = [tool];
    const entry = entryAt(
      runAt(records, 0, undefined, () => ({ kind: 'run-tools', tools })),
      0,
    );

    tool.name = 'changed';
    tool.inputSchema.properties.path.type = 'number';
    tools.push({ ...tool });

    expect(entry).toEqual({
      kind: 'run-tools',
      seq: 2,
      tools: [
        {
          name: 'read',
          description: '读取文件',
          inputSchema: {
            type: 'object',
            properties: { path: { type: 'string' } },
            required: ['path'],
          },
        },
      ],
    });
  });
});

/**
 * 一份**照实测形状**造的日志：`system.prompt` 写在 `run.model` **之前**
 * （`composition/agent.ts` 的 `start()` 里 `recordPrompt` 排在 `recordRunModel` 前面），
 * 每次运行一遍。用户真实日志里 seq 1..17 就是这个样子。
 */
function twoRunLog() {
  return log(
    { type: 'session.started', sessionId: 's1' },
    { type: 'system.prompt', text: 'x'.repeat(40) },
    runModel('r1', 'gpt-5'),
    turnStarted(at('2026-03-01T10:00:00Z')),
    userMessage('调研万科发展始末'),
    {
      type: 'extension',
      extType: 'plugin.p_Zml4dHVyZQ.injected',
      payload: { text: '上次查到的东西' },
    },
    assistantMessage({
      text: '我先查一下',
      toolCalls: [toolCall('c1', 'Grep', { q: 'a' })],
    }),
    toolResult({ callId: 'c1', name: 'Grep' }),
    turnEnded(at('2026-03-01T10:00:10Z')),
    runSettled({
      runId: 'r1',
      status: 'ok',
      steps: 2,
      usage: usage({ inputTokens: 1000, outputTokens: 240, wallMs: 10_600 }),
      at: at('2026-03-01T10:00:11Z'),
    }),
    { type: 'system.prompt', text: 'y'.repeat(50) },
    runModel('r2', 'gpt-5-mini', 'p2'),
    turnStarted(at('2026-03-01T10:01:00Z')),
    userMessage('继续'),
    assistantMessage({ toolCalls: [toolCall('c2', 'Bash')] }),
    toolResult({ callId: 'c2', name: 'Bash', isError: true, code: 'launch-failed' }),
    turnEnded(at('2026-03-01T10:01:05Z')),
    runSettled({
      runId: 'r2',
      status: 'error',
      steps: 1,
      errorCode: 'TOOL_EXECUTION_IMPOSSIBLE',
      usage: usage({ inputTokens: 20, outputTokens: 5, wallMs: 5_000 }),
      at: at('2026-03-01T10:01:06Z'),
    }),
  );
}

describe('foldSessionReplay · 主分组是运行', () => {
  it('一个会话折成它的每一次运行，收场 / 步数 / token / 耗时都从 run.settled 来', () => {
    const replay = foldSessionReplay(twoRunLog());

    expect(replay.runs.map((one) => one.runId)).toEqual(['r1', 'r2']);
    expect(replay.runs.map((one) => one.model)).toEqual(['gpt-5', 'gpt-5-mini']);
    expect(replay.runs.map((one) => one.profileId)).toEqual([undefined, 'p2']);
    expect(replay.runs.map((one) => one.status)).toEqual(['ok', 'error']);
    expect(replay.runs.map((one) => one.steps)).toEqual([2, 1]);
    expect(replay.runs.map((one) => one.turns)).toEqual([1, 1]);
    expect(replay.runs.map((one) => one.durationMs)).toEqual([10_600, 5_000]);
    expect(replay.runs.map((one) => one.errorCode)).toEqual([
      undefined,
      'TOOL_EXECUTION_IMPOSSIBLE',
    ]);
    expect(replay.runs[0]?.tokens).toEqual({
      runs: 1,
      inputTokens: 1000,
      outputTokens: 240,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    });
  });

  it('时间轴取块内最早 / 最晚的 at——日志里只有轮次留痕与 run.settled 带 at', () => {
    const first = runAt(twoRunLog(), 0);

    expect(first.startedAt).toBe(at('2026-03-01T10:00:00Z'));
    expect(first.endedAt).toBe(at('2026-03-01T10:00:11Z'));
  });

  it('系统提示词写在 run.model 之前，仍然算在它引发的那次运行里', () => {
    const replay = foldSessionReplay(twoRunLog());

    // 第一块把 `session.started` 与系统提示词一起收进来：它们是这次 `start()` 写的。
    expect(kindsOf(replay.runs[0] as SessionReplayRun).slice(0, 3)).toEqual([
      'session-started',
      'system-prompt',
      'user',
    ]);
    // 第二次运行同理——不然每次运行前面都会挂一块「没有运行标记」的碎片。
    expect(kindsOf(replay.runs[1] as SessionReplayRun)[0]).toBe('system-prompt');
    expect(replay.runs).toHaveLength(2);
  });

  it('把本轮冻结的工具表投影为已知条目，而不是只剩 run.tools 的逃生舱记录', () => {
    const run = runAt(
      log(
        runModel('r1', 'gpt-5'),
        {
          type: 'run.tools',
          runId: 'r1',
          tools: [
            {
              name: 'read',
              description: '读取文件',
              inputSchema: { type: 'object', properties: {} },
            },
            {
              name: 'edit',
              description: '编辑文件',
              inputSchema: { type: 'object', properties: {} },
            },
          ],
        },
        runSettled({ runId: 'r1' }),
      ),
      0,
    );

    expect(run.entries).toContainEqual({
      kind: 'run-tools',
      seq: 2,
      tools: [
        {
          name: 'read',
          description: '读取文件',
          inputSchema: { type: 'object', properties: {} },
        },
        {
          name: 'edit',
          description: '编辑文件',
          inputSchema: { type: 'object', properties: {} },
        },
      ],
    });
  });

  it('把审批请求投影为已知条目，并按调用标识关联原始工具参数', () => {
    const run = runAt(
      log(
        runModel('r1', 'gpt-5'),
        assistantMessage({
          toolCalls: [toolCall('call-approval', 'Bash', { command: 'pnpm test' })],
        }),
        {
          type: 'approval.requested',
          approvalId: 'approval-1',
          auditId: 'audit-1',
          callId: 'call-approval',
          toolName: 'Bash',
          actionSummary: '执行项目测试',
          mode: 'standard',
          modeSource: 'user-default',
        },
        runSettled({ runId: 'r1' }),
      ),
      0,
    );

    expect(run.entries).toContainEqual({
      kind: 'approval-requested',
      seq: 3,
      approvalId: 'approval-1',
      callId: 'call-approval',
      toolName: 'Bash',
      actionSummary: '执行项目测试',
      mode: 'standard',
      modeSource: 'user-default',
      input: { command: 'pnpm test' },
    });
  });

  it('提示词指纹未变而没有重复落盘时，后续每次运行仍展示当时生效的提示词', () => {
    const records = log(
      { type: 'system.prompt', text: '同一份系统提示词' },
      runModel('r1', 'gpt-5'),
      userMessage('第一轮'),
      runSettled({ runId: 'r1' }),
      runModel('r2', 'gpt-5'),
      userMessage('第二轮'),
      runSettled({ runId: 'r2' }),
    );

    const replay = foldSessionReplay(records);
    const prompts = replay.runs.map((run) =>
      run.entries.filter((entry) => entry.kind === 'system-prompt'),
    );

    expect(prompts).toHaveLength(2);
    expect(prompts[0]).toHaveLength(1);
    expect(prompts[1]).toEqual([{ ...prompts[0]?.[0], inherited: true }]);
  });

  it('轮次留痕只计进「几步」，不占条目；条目里也没有运行边界那两条', () => {
    const first = runAt(twoRunLog(), 0);

    expect(kindsOf(first)).toEqual([
      'session-started',
      'system-prompt',
      'user',
      'other',
      'assistant',
    ]);
  });

  /**
   * **缝里的轮次留痕不算这次运行的步数，但必须看得见。**
   *
   * 一块比 `segments.ts` 划的那一段往前多含一道缝（系统提示词写在 `run.model` 之前）。
   * 「几步」如果照整块数，同一个 `runId` 在回放页与明细页上就会显示不同的轮次——
   * 而那正是本 change 一直在防的「两份真相」，且没有任何东西会报错。
   *
   * 另一半同样要钉：不计进步数**不等于**可以丢掉。缝里出现轮次留痕本身就是日志坏了的
   * 证据，它得以一条普通留痕的形态露在条目里。
   */
  it('缝里的轮次留痕不计进步数，但照样占一条条目', () => {
    const records = log(
      runModel('r1', 'gpt-5'),
      turnStarted(at('2026-03-01T10:00:00Z')),
      runSettled({ runId: 'r1' }),
      // 收场之后、下一次 `run.model` 之前——这一条落在缝里。
      turnStarted(at('2026-03-01T10:00:30Z')),
      runModel('r2', 'gpt-5'),
      turnStarted(at('2026-03-01T10:01:00Z')),
      runSettled({ runId: 'r2' }),
    );
    const second = runAt(records, 1);

    expect(second.runId).toBe('r2');
    expect(second.turns).toBe(1);
    expect(second.turns).toBe(inspectRun({ records }, 'r2')?.turns);
    // 丢不得：它是日志坏了的现场证据。
    expect(second.entries.map((entry) => [entry.kind, entry.seq])).toEqual([['notice', 4]]);
  });

  it('「几轮」与 inspectRun 是同一个数字——分段只有一份真相（design D3）', () => {
    const records = twoRunLog();
    const replay = foldSessionReplay(records);

    for (const one of replay.runs) {
      const detail = inspectRun({ records }, one.runId as string);
      expect(detail?.turns).toBe(one.turns);
      expect(detail?.toolCalls.map((call) => call.callId)).toEqual(
        toolCallsOf(one).map((call) => call.callId),
      );
      expect(detail?.toolCalls.map((call) => call.outcome)).toEqual(
        toolCallsOf(one).map((call) => call.outcome),
      );
    }
  });
});

/** 一块里全部的工具调用，按发起顺序。 */
function toolCallsOf(run: SessionReplayRun) {
  return run.entries.flatMap((entry) => (entry.kind === 'assistant' ? entry.toolCalls : []));
}

describe('foldSessionReplay · 工具调用与结果按 callId 配对', () => {
  it('配上的带结果状态、错误码与输出字数，并指回结果那一条', () => {
    const second = runAt(twoRunLog(), 1);
    const [call] = toolCallsOf(second);

    expect(call?.name).toBe('Bash');
    expect(call?.outcome).toBe('error');
    expect(call?.code).toBe('launch-failed');
    expect(call?.resultSeq).toBe(16);
  });

  it('入参原样带上——工具目标明细没有它就写不出来', () => {
    const [call] = toolCallsOf(runAt(twoRunLog(), 0));

    expect(call?.input).toEqual({ q: 'a' });
  });

  it('助手思考与工具结果正文都可回放，长结果只带有界预览并明确标记截断', () => {
    const output = 'x'.repeat(25_000);
    const records = log(
      runModel('r1', 'gpt-5'),
      assistantMessage({
        reasoning: '先核对工作区，再运行测试。',
        toolCalls: [toolCall('c1', 'Bash', { command: 'pnpm test' })],
      }),
      toolResult({ callId: 'c1', name: 'Bash', output }),
      runSettled({ runId: 'r1' }),
    );

    const assistant = entryAt(runAt(records, 0), 0);
    expect(assistant).toMatchObject({
      kind: 'assistant',
      reasoning: '先核对工作区，再运行测试。',
    });
    const [call] = toolCallsOf(runAt(records, 0));
    expect(call).toMatchObject({ outputChars: 25_000, outputTruncated: true });
    expect(call?.outputPreview?.length).toBe(20_000);
    expect(call?.outputPreview).toBe(output.slice(0, 20_000));
  });

  it('模型消息与工具调用保留持久化的开始时刻和真实耗时', () => {
    const records = log(
      runModel('r1', 'gpt-5'),
      assistantMessage({
        at: 1_000,
        durationMs: 400,
        toolCalls: [toolCall('c1', 'Bash', { command: 'pnpm test' })],
      }),
      toolResult({ callId: 'c1', name: 'Bash', at: 1_400, durationMs: 250 }),
      runSettled({ runId: 'r1' }),
    );

    const assistant = entryAt(runAt(records, 0), 0);
    expect(assistant).toMatchObject({ kind: 'assistant', at: 1_000, durationMs: 400 });
    const [call] = toolCallsOf(runAt(records, 0));
    expect(call).toMatchObject({ at: 1_400, durationMs: 250 });
  });

  it('审批请求按审批标识关联结局中记录的真实等待时长', () => {
    const records = log(
      runModel('r1', 'gpt-5'),
      {
        type: 'approval.requested',
        approvalId: 'approval-1',
        auditId: 'audit-1',
        callId: 'call-1',
        toolName: 'Bash',
        actionSummary: '执行项目测试',
        mode: 'standard',
        modeSource: 'user-default',
        at: 2_000,
      },
      {
        type: 'approval.resolved',
        approvalId: 'approval-1',
        auditId: 'audit-1',
        decision: 'allowed-once',
        source: 'user',
        at: 2_900,
        durationMs: 900,
      },
      runSettled({ runId: 'r1' }),
    );

    const [requested, resolved] = runAt(records, 0).entries;
    expect(requested).toMatchObject({
      kind: 'approval-requested',
      approvalId: 'approval-1',
      at: 2_000,
      durationMs: 900,
    });
    expect(resolved).toMatchObject({ kind: 'approval-resolved', at: 2_900 });
    expect(resolved).not.toHaveProperty('durationMs');
  });

  it('调了没结果：outcome 整个缺席，不是 ok 也不是 error', () => {
    const records = log(
      runModel('r1', 'gpt-5'),
      assistantMessage({ toolCalls: [toolCall('c1', 'Bash'), toolCall('c2', 'Glob')] }),
      toolResult({ callId: 'c2', name: 'Glob' }),
      runSettled({ runId: 'r1' }),
    );

    const calls = toolCallsOf(runAt(records, 0));
    expect(calls.map((call) => call.callId)).toEqual(['c1', 'c2']);
    expect(calls.map((call) => call.outcome)).toEqual([undefined, 'ok']);
  });

  it('有结果没调用：单独占一条条目，绝不静默丢掉', () => {
    const records = log(
      runModel('r1', 'gpt-5'),
      toolResult({
        callId: 'ghost',
        name: 'Bash',
        isError: true,
        code: 'launch-failed',
        output: '无法启动命令',
      }),
      runSettled({ runId: 'r1' }),
    );

    const entry = entryAt(runAt(records, 0), 0);
    expect(entry.kind).toBe('orphan-tool-result');
    expect(entry).toMatchObject({
      callId: 'ghost',
      name: 'Bash',
      code: 'launch-failed',
      outputPreview: '无法启动命令',
      outputTruncated: false,
    });
  });
});

describe('foldSessionReplay · 没有记账的那些形态', () => {
  it('没有 run.settled：token / 收场 / 步数 / 耗时整个缺席，而不是一堆 0（design D8）', () => {
    const records = log(
      runModel('r1', 'gpt-5'),
      turnStarted(at('2026-03-01T10:00:00Z')),
      userMessage('嗨'),
    );

    const one = runAt(records, 0);
    expect(one.runId).toBe('r1');
    expect(one.tokens).toBeUndefined();
    expect(one.status).toBeUndefined();
    expect(one.steps).toBeUndefined();
    expect(one.durationMs).toBeUndefined();
    expect(one.warnings.map((warning) => warning.issue)).toEqual(['unsettled']);
  });

  it('整份日志一条 run.model 都没有（老日志）：仍然折得出一块，内容一条不少', () => {
    const records = log(
      { type: 'system.prompt', text: 'p' },
      turnStarted(at('2026-03-01T10:00:00Z')),
      userMessage('嗨'),
      assistantMessage({ text: '在' }),
      turnEnded(at('2026-03-01T10:00:03Z')),
    );

    const replay = foldSessionReplay(records);
    expect(replay.runs).toHaveLength(1);
    const one = replay.runs[0] as SessionReplayRun;
    expect(one.runId).toBeUndefined();
    expect(one.tokens).toBeUndefined();
    expect(one.turns).toBe(1);
    expect(kindsOf(one)).toEqual(['system-prompt', 'user', 'assistant']);
    // 没有 `run.model` 就没有「这次运行没收场」可言——它压根没开过。
    expect(one.warnings).toEqual([]);
  });

  it('只有后半截（宿主只递了 run.settled）：收场与 token 照给，模型名缺席', () => {
    const records = log(
      userMessage('嗨'),
      runSettled({ runId: 'r1', usage: usage({ inputTokens: 7 }) }),
    );

    const one = runAt(records, 0);
    expect(one.runId).toBe('r1');
    expect(one.model).toBeUndefined();
    expect(one.tokens?.inputTokens).toBe(7);
    expect(one.warnings).toEqual([]);
  });

  it('末尾还有事件却没有下一次运行：单独一块，runId 缺席', () => {
    const records = log(runModel('r1', 'gpt-5'), runSettled({ runId: 'r1' }), {
      type: 'system.prompt',
      text: 'p',
    });

    const replay = foldSessionReplay(records);
    expect(replay.runs.map((one) => one.runId)).toEqual(['r1', undefined]);
    expect(kindsOf(replay.runs[1] as SessionReplayRun)).toEqual(['system-prompt']);
  });

  it('末尾未归属运行的诊断块也展示当时生效的最近提示词', () => {
    const records = log(
      { type: 'system.prompt', text: '当前生效的系统提示词' },
      runModel('r1', 'gpt-5'),
      runSettled({ runId: 'r1' }),
      { type: 'extension', extType: 'summon.selected', payload: {} },
    );

    const tail = runAt(records, 1);
    expect(tail.entries.filter((entry) => entry.kind === 'system-prompt')).toEqual([
      { kind: 'system-prompt', seq: 1, text: '当前生效的系统提示词', inherited: true },
    ]);
  });
});

describe('foldSessionReplay · 并发前提被打破时（design D3）', () => {
  it('同一 runId 重开：取最近一段，并报 reopened', () => {
    const records = log(
      runModel('r1', 'gpt-5'),
      userMessage('第一次'),
      runModel('r1', 'gpt-5'),
      userMessage('第二次'),
      runSettled({ runId: 'r1' }),
    );

    const replay = foldSessionReplay(records);
    const last = replay.runs[replay.runs.length - 1] as SessionReplayRun;
    expect(last.runId).toBe('r1');
    expect(last.warnings.map((warning) => warning.issue)).toContain('reopened');
  });

  it('段内插进别的 runId：数字照给，但把这件事报出来', () => {
    const records = log(
      runModel('r1', 'gpt-5'),
      runModel('r2', 'gpt-5'),
      userMessage('谁的？'),
      runSettled({ runId: 'r1' }),
      runSettled({ runId: 'r2' }),
    );

    const first = runAt(records, 0);
    expect(first.runId).toBe('r1');
    expect(first.warnings.filter((one) => one.issue === 'overlapping')).toEqual([
      { issue: 'overlapping', seq: 2, otherRunId: 'r2' },
    ]);
  });

  it('首尾相接不算并发，一条警告都不报', () => {
    const replay = foldSessionReplay(twoRunLog());

    expect(replay.runs.flatMap((one) => one.warnings)).toEqual([]);
  });
});

describe('foldSessionReplay · 分块是一个划分，没有任何一条被静默丢掉', () => {
  it('条目 + 运行边界 + 段内轮次留痕，加起来恰好是日志条数', () => {
    const records = log(
      { type: 'session.started', sessionId: 's1' },
      { type: 'system.prompt', text: 'p' },
      runModel('r1', 'gpt-5'),
      turnStarted(at('2026-03-01T10:00:00Z')),
      userMessage('嗨'),
      { type: 'extension', extType: 'plugin.p_Zml4dHVyZQ.injected', payload: { text: 'm' } },
      { type: 'extension', extType: 'plugin.p_Zml4dHVyZQ.injected', payload: { text: 'w' } },
      assistantMessage({ text: '在', toolCalls: [toolCall('c1', 'Read')] }),
      toolResult({ callId: 'c1', name: 'Read' }),
      subagentReport({ subagentId: 'a1', expert: 'research' }),
      {
        type: 'session.notice',
        level: 'warn',
        message: '端点降级',
        code: 'topos.model.stream-degraded',
      },
      turnEnded(at('2026-03-01T10:00:09Z')),
      runSettled({ runId: 'r1' }),
    );

    const replay = foldSessionReplay(records);
    const entries = replay.runs.reduce((sum, one) => sum + one.entries.length, 0);
    const pairedResults = 1;
    const boundaries = 2;
    const turnNotices = 2;

    expect(replay.events).toBe(records.length);
    expect(entries + pairedResults + boundaries + turnNotices).toBe(records.length);
  });

  it('会话派生记录使用已知语义档，并保留来源位置与种子条数', () => {
    const records = log(
      runModel('r1', 'gpt-5'),
      { type: 'session.forked', parentSessionId: 'p', parentSeq: 3, seedCount: 1 },
      runSettled({ runId: 'r1' }),
    );

    expect(entryAt(runAt(records, 0), 0)).toEqual({
      kind: 'session-forked',
      seq: 2,
      parentSessionId: 'p',
      parentSeq: 3,
      seedCount: 1,
    });
  });

  it('owner 缺席时 member.wakeup 降为通用条目，不再由 core 给 canonical 解释', () => {
    const records = log(
      runModel('r1', 'gpt-5'),
      {
        type: 'member.wakeup',
        text: '成员「撰稿」已收场：工作项 w1 进了 done。',
        member: '撰稿',
        workItemId: 'w1',
        status: 'completed',
      },
      runSettled({ runId: 'r1' }),
    );

    expect(entryAt(runAt(records, 0), 0)).toEqual({
      kind: 'other',
      seq: 2,
      eventType: 'member.wakeup',
    });
  });

  it('会话开始与审批结局都使用已知语义档，而不是只剩内部事件名', () => {
    const records = log(
      { type: 'session.started', sessionId: 's1', cwd: '/workspace' },
      runModel('r1', 'gpt-5'),
      {
        type: 'approval.resolved',
        approvalId: 'approval-1',
        auditId: 'audit-1',
        decision: 'allowed-once',
        source: 'user',
        candidateId: 'candidate-1',
        ruleScope: 'session',
      },
      runSettled({ runId: 'r1' }),
    );

    expect(runAt(records, 0).entries).toEqual([
      { kind: 'session-started', seq: 1, sessionId: 's1', cwd: '/workspace' },
      {
        kind: 'approval-resolved',
        seq: 3,
        approvalId: 'approval-1',
        auditId: 'audit-1',
        decision: 'allowed-once',
        source: 'user',
        candidateId: 'candidate-1',
        ruleScope: 'session',
      },
    ]);
  });

  /**
   * **扩展事件要把信封里那个类型带出来。**
   *
   * `type` 对这一支恒等于字符串 `extension`——十个能力块落下的每一条都长成同一个样子。
   * 只带 `type` 的后果实测过：宿主的 `summon.selected`（「这段对话中途换过人吗」，
   * 那条事件的读者本来就是人）在回放页上显示成「未知记录类型 extension」，
   * 与另外九个能力块的记录**逐字相同**，排障的人一条都分不出来。
   *
   * `extType` 才是投影键（`session/model-visible.ts` 就按它分发），因此它也是
   * 这一档唯一说得出「这是谁落的哪一件事」的那一栏。载荷仍然不带：core 一个字段
   * 都不认识它，摊开来只会把一份别人的私有结构印在这一页上。
   */
  it('扩展事件走 other 那一档时带得出 extType——十个能力块不再长成同一条', () => {
    const records = log(
      runModel('r1', 'gpt-5'),
      {
        type: 'extension',
        extType: 'summon.selected',
        payload: { summoned: { kind: 'expert', id: 'ui-designer' } },
      },
      runSettled({ runId: 'r1' }),
    );

    expect(entryAt(runAt(records, 0), 0)).toEqual({
      kind: 'other',
      seq: 2,
      eventType: 'extension',
      extType: 'summon.selected',
    });
  });

  it('扩展只有显式登记最小化投影后，重放面才携带展示载荷', () => {
    const dispose = registerExtensionReplayPayload('private.event', (event) => ({
      count: Array.isArray(event.payload.items) ? event.payload.items.length : 0,
    }));
    try {
      const records = log(
        runModel('r1', 'gpt-5'),
        {
          type: 'extension',
          extType: 'private.event',
          payload: { secret: '不得透传', items: ['a', 'b'] },
        },
        runSettled({ runId: 'r1' }),
      );

      expect(entryAt(runAt(records, 0), 0)).not.toHaveProperty('extensionPayload');
      expect(entryAt(runAt(records, 0, extensionReplayPayloadOf), 0)).toMatchObject({
        extType: 'private.event',
        extensionPayload: { count: 2 },
      });
      expect(JSON.stringify(entryAt(runAt(records, 0, extensionReplayPayloadOf), 0))).not.toContain(
        '不得透传',
      );
    } finally {
      dispose();
    }
  });

  it('内置运行时提醒只向观察面提供模型实际读取的正文', () => {
    const language = languageReminderEvent('r1');
    const failure = failureGuidanceEvent({
      runId: 'r1',
      used: 6,
      limit: 12,
      level: 0,
      budget: 'tool',
      recentCodes: ['command-failed'],
    });

    expect(extensionReplayPayloadOf(language)).toEqual({ text: language.payload.text });
    expect(extensionReplayPayloadOf(failure)).toEqual({ text: failure.payload.text });
  });

  it('owner 缺席时平台消息保留自己的字段，原生插件事件降为通用条目', () => {
    const records = log(
      runModel('r1', 'gpt-5'),
      { type: 'extension', extType: 'plugin.p_Zml4dHVyZQ.injected', payload: { text: '待办' } },
      {
        type: 'user.message',
        text: '看这张图',
        attachments: [{ locator: { kind: 'blob', id: 'b1' } as never }],
      },
      subagentReport({ subagentId: 'a1', expert: 'research', status: 'failed' }),
      runSettled({ runId: 'r1' }),
    );

    const one = runAt(records, 0);
    expect(one.entries).toEqual([
      {
        kind: 'other',
        seq: 2,
        eventType: 'extension',
        extType: 'plugin.p_Zml4dHVyZQ.injected',
      },
      { kind: 'user', seq: 3, text: '看这张图', attachments: 1 },
      { kind: 'other', seq: 4, eventType: 'subagent.report' },
    ]);
  });
});

describe('foldSessionReplay · presented 条目（G2 / U5）', () => {
  /** `plugin.<pluginKey>.<local>`；pluginKey 用一个形状合法的合成键，core 只判形状。 */
  const PLUGIN_TYPE = 'plugin.p_Zml4dHVyZQ.card';
  const DISPLAY = {
    title: '合成卡片',
    tag: '合成',
    blocks: [{ kind: 'text' as const, text: '正文', format: 'prose' as const }],
  };
  const sealed = (
    extType: string,
    descriptor: Record<string, unknown> = DISPLAY,
  ): SessionEvent => ({
    type: 'extension',
    extType,
    payload: { secret: '不得透传' },
    uiPresentation: { version: 1, kind: 'descriptor', descriptor: descriptor as never },
  });

  it('owner 缺席时，命名空间事件上封存的描述符还原成 presented，owner 取自类型', () => {
    const records = log(runModel('r1', 'gpt-5'), sealed(PLUGIN_TYPE), runSettled({ runId: 'r1' }));

    expect(entryAt(runAt(records, 0), 0)).toMatchObject({
      kind: 'presented',
      eventType: 'extension',
      extType: PLUGIN_TYPE,
      owner: 'p_Zml4dHVyZQ',
      display: DISPLAY,
    });
    expect(JSON.stringify(entryAt(runAt(records, 0), 0))).not.toContain('不得透传');
  });

  it('封存描述符优先于登记过的展示载荷投影；非命名空间事件不走这一级', () => {
    const payload: ExtensionReplayPayloadProjector = () => ({ shown: true });
    const records = log(
      runModel('r1', 'gpt-5'),
      sealed(PLUGIN_TYPE),
      sealed('fixture.legacy'),
      runSettled({ runId: 'r1' }),
    );
    const run = runAt(records, 0, payload);

    expect(entryAt(run, 0).kind).toBe('presented');
    expect(entryAt(run, 1)).toMatchObject({ kind: 'other', extType: 'fixture.legacy' });
  });

  it('活动 owner 的投影优先于封存描述符', () => {
    const records = log(runModel('r1', 'gpt-5'), sealed(PLUGIN_TYPE), runSettled({ runId: 'r1' }));
    const owner = () => ({
      kind: 'presented' as const,
      eventType: 'extension' as const,
      extType: PLUGIN_TYPE,
      owner: 'p_Zml4dHVyZQ',
      display: { title: 'owner 投影' },
    });

    expect(entryAt(runAt(records, 0, undefined, owner), 0)).toMatchObject({
      kind: 'presented',
      display: { title: 'owner 投影' },
    });
  });

  it('越界的描述符不进 presented，降为 other', () => {
    const records = log(
      runModel('r1', 'gpt-5'),
      sealed(PLUGIN_TYPE, { title: '合成', tag: '一个超过十六个字的标签一个超过十六个字' }),
      sealed(PLUGIN_TYPE, { title: '合成', summary: 'x'.repeat(97) }),
      sealed(PLUGIN_TYPE, { title: 'x'.repeat(121) }),
      runSettled({ runId: 'r1' }),
    );

    expect(kindsOf(runAt(records, 0))).toEqual(['other', 'other', 'other']);
  });
});
