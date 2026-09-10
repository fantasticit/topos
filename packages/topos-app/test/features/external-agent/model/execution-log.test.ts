/**
 * **执行日志折成时间线。**
 *
 * 这里断的是折叠规则本身：几步、每步是什么、结果如何、原始记录去了哪儿。
 * 不断任何一句文案 —— 判据落在结构上（`rules/tdd-workflow.md`「别测表现层」）。
 *
 * 夹具形态取自本机一条真实会话的任务日志
 * （`~/.topos/external-agent/users/<用户>/events/<任务>/events-00000.jsonl`）：
 * 3769 条事件里 3739 条是 `provider`，其中 2230 条是 `content_block_delta`。
 */
import { describe, expect, it } from 'vitest';

import { summarizeExecutionLog } from '@/features/external-agent/model/execution-log.js';
import type { ExternalLog } from '@/features/external-agent/model/types.js';

let seq = 0;
function log(kind: string, extra: Record<string, unknown> = {}): ExternalLog {
  seq += 1;
  return { seq, event: { kind, at: 1_000 + seq * 1_000, ...extra } };
}
function observation(data: unknown): ExternalLog {
  return log('provider', { data: { kind: 'observation', data } });
}
function snapshot(status: string): ExternalLog {
  return log('state', {
    data: {
      id: 'task-1',
      revision: seq,
      ownerPid: 32958,
      lifecycleId: 'ee2992ec',
      profile: { id: 'claude', provider: 'claude' },
      status,
    },
  });
}
function reset() {
  seq = 0;
}

describe('执行日志折叠', () => {
  it('同一状态的多份任务快照只留一步', () => {
    reset();
    const summary = summarizeExecutionLog(
      [snapshot('running'), snapshot('running'), snapshot('running'), snapshot('completed')],
      'claude',
    );

    expect(summary.steps.map((step) => step.kind)).toEqual(['status', 'status']);
    expect(summary.steps.map((step) => step.outcome)).toEqual(['running', 'ok']);
    // 被折掉的那两条没有消失，只是不单独占一步。
    expect(summary.merged).toBe(2);
  });

  it('授权的请求与裁决折成同一步，指纹落在原始记录里', () => {
    reset();
    const fingerprint = '1bff0dd833aa6596bba213210877b0eef2864de0';
    const summary = summarizeExecutionLog(
      [
        log('authorization', { data: { source: 'direct-user-mention', fingerprint } }),
        log('authorization', { data: { fingerprint, allowed: true } }),
      ],
      'claude',
    );

    expect(summary.steps).toHaveLength(1);
    expect(summary.steps[0]?.outcome).toBe('ok');
    // 第一屏读不到指纹……
    expect(summary.steps[0]?.title.includes(fingerprint)).toBe(false);
    expect(summary.steps[0]?.status.includes(fingerprint)).toBe(false);
    // ……但它没被删掉。
    expect(summary.steps[0]?.evidence.some((row) => row.json.includes(fingerprint))).toBe(true);
  });

  it('未获授权的那一步判为失败', () => {
    reset();
    const summary = summarizeExecutionLog(
      [
        log('authorization', { data: { source: 'direct-user-mention', fingerprint: 'f' } }),
        log('authorization', { data: { fingerprint: 'f', allowed: false } }),
      ],
      'claude',
    );

    expect(summary.steps.map((step) => step.outcome)).toEqual(['error']);
  });

  it('Claude 的工具调用与结果配成一步，流式分片全部合并', () => {
    reset();
    const summary = summarizeExecutionLog(
      [
        observation({ type: 'content_block_start', index: 0, content_block: { type: 'tool_use' } }),
        observation({ type: 'content_block_delta', index: 0, delta: { partial_json: '{"c' } }),
        observation({ type: 'content_block_delta', index: 0, delta: { partial_json: 'md"}' } }),
        observation({
          type: 'tool_use',
          id: 'toolu_1',
          name: 'Bash',
          input: { command: 'git status --short' },
        }),
        observation({
          type: 'user',
          message: {
            role: 'user',
            content: [
              { type: 'tool_result', tool_use_id: 'toolu_1', is_error: false, content: ' M a.ts' },
            ],
          },
        }),
      ],
      'claude',
    );

    expect(summary.steps.map((step) => [step.kind, step.outcome])).toEqual([['tool', 'ok']]);
    expect(summary.steps[0]?.body).toBe(' M a.ts');
    expect(summary.merged).toBe(3);
  });

  it('工具报错的那一步判为失败', () => {
    reset();
    const summary = summarizeExecutionLog(
      [
        observation({ type: 'tool_use', id: 't', name: 'Read', input: { file_path: '/w/a.ts' } }),
        observation({
          type: 'user',
          message: {
            content: [{ type: 'tool_result', tool_use_id: 't', is_error: true, content: 'ENOENT' }],
          },
        }),
      ],
      'claude',
    );

    expect(summary.steps.map((step) => step.outcome)).toEqual(['error']);
  });

  /**
   * **被收走的工具不是跑砸的工具。**任务停了以后还开着的那一步标「未完成」，
   * 判为失败会把用户支去查一个根本不存在的错误。
   */
  it('任务已结算时，仍开着的工具不判为失败', () => {
    reset();
    const logs = [observation({ type: 'tool_use', id: 't', name: 'Bash', input: {} })];

    expect(summarizeExecutionLog(logs, 'claude', 'running').steps[0]?.outcome).toBe('running');
    expect(summarizeExecutionLog(logs, 'claude', 'cancelled').steps[0]?.outcome).toBe('info');
  });

  it('Codex 的 JSON-RPC 条目也折成工具步', () => {
    reset();
    const summary = summarizeExecutionLog(
      [
        log('provider', {
          data: {
            kind: 'observation',
            data: {
              method: 'item/started',
              params: { item: { id: 'i1', type: 'commandExecution', command: 'pnpm test' } },
            },
          },
        }),
        observation({
          method: 'item/commandExecution/outputDelta',
          params: { itemId: 'i1', delta: 'ok' },
        }),
        observation({
          id: 'i1',
          type: 'commandExecution',
          status: 'completed',
          aggregatedOutput: 'ok',
        }),
      ],
      'codex',
    );

    expect(summary.steps.map((step) => [step.kind, step.outcome])).toEqual([['tool', 'ok']]);
  });

  it('Gemini 的工具事件也折成工具步', () => {
    reset();
    const summary = summarizeExecutionLog(
      [
        observation({
          type: 'tool_use',
          tool_id: 'g1',
          tool_name: 'run_shell_command',
          parameters: { command: 'ls' },
        }),
        observation({
          type: 'tool_result',
          tool_id: 'g1',
          status: 'error',
          error: { message: '失败' },
        }),
      ],
      'gemini',
    );

    expect(summary.steps.map((step) => [step.kind, step.outcome])).toEqual([['tool', 'error']]);
  });

  it('模型正文连成一段，被工具调用截断后另起一步', () => {
    reset();
    const summary = summarizeExecutionLog(
      [
        log('provider', { data: { kind: 'text', text: '我先' } }),
        log('provider', { data: { kind: 'text', text: '看一下。' } }),
        observation({ type: 'tool_use', id: 't', name: 'Bash', input: { command: 'ls' } }),
        log('provider', { data: { kind: 'text', text: '看完了。' } }),
      ],
      'claude',
    );

    expect(summary.steps.map((step) => step.kind)).toEqual(['reply', 'tool', 'reply']);
    expect(summary.steps[0]?.body).toBe('我先看一下。');
  });

  it('结果一步带上用量，失败原因进正文', () => {
    reset();
    const summary = summarizeExecutionLog(
      [
        log('result', {
          data: {
            status: 'failed',
            error: 'Credit balance is too low',
            usage: { inputTokens: 19330, outputTokens: 111 },
          },
        }),
      ],
      'claude',
    );

    expect(summary.steps[0]?.outcome).toBe('error');
    expect(summary.steps[0]?.body).toBe('Credit balance is too low');
    expect(summary.steps[0]?.details.map((detail) => detail.label)).toEqual(['用量']);
  });

  it('每一条原始事件都归到某一步名下，超出的报数而不是静悄悄少掉', () => {
    reset();
    const noise = Array.from({ length: 40 }, () => observation({ type: 'message_stop' }));
    const summary = summarizeExecutionLog([log('submitted', { text: '你好' }), ...noise], 'claude');

    const step = summary.steps[0]!;
    expect(step.evidence).toHaveLength(12);
    expect(step.evidence.length + step.evidenceOmitted).toBe(41);
    expect(summary.merged).toBe(40);
  });

  it('提交与交付分成两步，交付那一步只报长度', () => {
    reset();
    const summary = summarizeExecutionLog(
      [log('submitted', { text: '你好' }), log('input', { text: 'x'.repeat(5000) })],
      'claude',
    );

    expect(summary.steps.map((step) => step.kind)).toEqual(['submitted', 'input']);
    expect(summary.steps[1]?.title.includes('x'.repeat(50))).toBe(false);
  });

  it('合入冲突判为失败', () => {
    reset();
    const summary = summarizeExecutionLog([log('merge', { data: { conflict: true } })], 'claude');

    expect(summary.steps.map((step) => [step.kind, step.outcome])).toEqual([['merge', 'error']]);
  });

  it('执行异常单独成一步', () => {
    reset();
    const summary = summarizeExecutionLog(
      [log('provider', { data: { kind: 'error', message: '进程退出' } })],
      'claude',
    );

    expect(summary.steps.map((step) => [step.kind, step.outcome])).toEqual([['error', 'error']]);
  });
});

/**
 * **每一行的主语是"做了什么"，因此摘要必须有实质。**
 *
 * 三家命令行的工具名与参数键各不相同，认不出的那几档（MCP、动态工具）也得能看出是哪一档。
 */
describe('内容摘要', () => {
  it.each([
    ['claude', { type: 'tool_use', id: 'a', name: 'Bash', input: { command: 'pnpm test' } }],
    ['claude', { type: 'tool_use', id: 'a', name: 'Read', input: { file_path: '/w/a.ts' } }],
    ['claude', { type: 'tool_use', id: 'a', name: 'Grep', input: { pattern: 'TODO' } }],
    [
      'claude',
      { type: 'tool_use', id: 'a', name: 'mcp__notion__search', input: { query: '季度报告' } },
    ],
    [
      'gemini',
      {
        type: 'tool_use',
        tool_id: 'a',
        tool_name: 'run_shell_command',
        parameters: { command: 'ls' },
      },
    ],
    [
      'gemini',
      {
        type: 'tool_use',
        tool_id: 'a',
        tool_name: 'read_many_files',
        parameters: { paths: ['/w/a.ts'] },
      },
    ],
  ] as const)('%s 的工具行带得出关键参数', (provider, data) => {
    reset();
    const step = summarizeExecutionLog([observation(data)], provider).steps[0]!;

    expect(step.title.includes(' · ')).toBe(true);
    expect(step.title.split(' · ').at(-1)).not.toBe('');
  });

  it('Codex 的命令与文件改动各自带得出对象', () => {
    reset();
    const summary = summarizeExecutionLog(
      [
        observation({
          method: 'item/started',
          params: { item: { id: 'c', type: 'commandExecution', command: 'pnpm build' } },
        }),
        observation({
          method: 'item/started',
          params: {
            item: { id: 'f', type: 'fileChange', changes: [{ path: '/w/a.ts', kind: {} }] },
          },
        }),
      ],
      'codex',
    );

    expect(summary.steps.map((step) => step.title.split(' · ').at(-1))).toEqual([
      'pnpm build',
      '/w/a.ts',
    ]);
  });

  /** 没有可读参数的那几档不许变成空标题——至少要说得出是哪一类动作。 */
  it('没有参数时仍然说得出是哪一类动作', () => {
    reset();
    const step = summarizeExecutionLog(
      [observation({ type: 'tool_use', id: 'a', name: 'TodoWrite', input: {} })],
      'claude',
    ).steps[0]!;

    expect(step.title).not.toBe('');
    expect(step.title.endsWith(' · ')).toBe(false);
  });
});
