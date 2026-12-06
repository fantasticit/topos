/**
 * P3-D 回放契约：录制里真实 Claude Code 发出的 `canUseTool` 参数，经线协议假进程变回
 * `can_use_tool` 控制请求（字段名见 SDK `sdk.d.ts` 5410 行 `SDKControlPermissionRequest`），
 * 由真实 SDK 0.3.333 交给引擎会话的回调；断言 SDK 写回程序的 `control_response`。
 *
 * 录制摘录（照抄进 `test/fixtures/engine/claude-permission-recordings.ts`，脱敏后按原件行号还原）：允许 `claude-approval-1796131839825.jsonl:57`；四次拒绝
 * `claude-approval-1796131856444.jsonl:67,95,115,134`；取消 `claude-cancel-1796132822541.jsonl:42`；
 * 扩展工具 `claude-extension-1796131911503.jsonl:14`（工具名与服务名按探针脚本里的名字、长度唯一还原）。
 */
import { tmpdir } from 'node:os';

import { describe, expect, it, vi } from 'vitest';

import type { PluginPermissionAnswer } from '@topos/plugin-node-api';

import { engineProfile, externalEngineOf } from '@/engine/engines.js';
import type { ProviderPermissionPort, ProviderPermissionRequest, ProviderTurn } from '@/ports.js';
import { createClaudeAdapter } from '@/providers/claude.js';
import { record } from '@/providers/shared.js';
import {
  fakeClaudeCli,
  flagValue,
  replyTurn,
  type FakeCliProcess,
} from '@test/fixtures/engine/fake-claude-cli.js';
import {
  claudeWireRequest as wireRequest,
  RECORDED_CAN_USE_TOOL,
} from '@test/fixtures/engine/claude-permission-recordings.js';

const SESSION = '0b6c9f1e-1111-4222-8333-944455556666';
const claude = externalEngineOf('claude-cli')!;

const {
  allowed: ALLOWED,
  denied: DENIED,
  cancelled: CANCELLED,
  extension: EXTENSION,
} = RECORDED_CAN_USE_TOOL;

type Reply = (
  request: ProviderPermissionRequest,
  signal: AbortSignal,
) => Promise<PluginPermissionAnswer>;

function answer(decision: PluginPermissionAnswer['decision'], input: unknown) {
  return {
    decision,
    cause: 'answered' as const,
    modelText: `模型说明-${decision}`,
    input,
    recordExecution: vi.fn(async () => 'recorded' as const),
  };
}

function hostPort(
  reply: Reply,
  owned = () => true,
  question: ProviderPermissionPort['question'] = async () => ({ outcome: 'unavailable' }),
) {
  const asked: ProviderPermissionRequest[] = [];
  const signals: AbortSignal[] = [];
  const port: ProviderPermissionPort = {
    owned,
    async ask(request, signal) {
      asked.push(request);
      signals.push(signal);
      return reply(request, signal);
    },
    question,
  };
  return { port, asked, signals };
}

/** 每句用户输入：依次发出这些控制请求、收齐答复，再按脚本收尾这一轮。 */
function replaying(
  requests: readonly Record<string, unknown>[],
  after: (process: FakeCliProcess) => void = (process) => replyTurn(process, SESSION, '好'),
) {
  const responses: Record<string, unknown>[] = [];
  const cli = fakeClaudeCli({
    onUser: (process) => {
      void (async () => {
        for (const [index, request] of requests.entries()) {
          const response = await process.request(`cli-${String(index)}`, request);
          responses.push(record(response.response));
        }
        after(process);
      })();
    },
  });
  return { cli, responses };
}

function engineTurn(permission: ProviderPermissionPort | undefined): ProviderTurn {
  return {
    profile: engineProfile(claude, 'claude-opus-4-8'),
    cwd: tmpdir(),
    prompt: '',
    preparePrompt: async () => '试一下',
    sessionKey: 'task-1',
    signal: new AbortController().signal,
    access: { level: 'workspace-write' },
    emit: async () => undefined,
    ...(permission === undefined ? {} : { permission }),
  };
}

describe('Claude 越界询问档：canUseTool 经宿主卡（录制回放）', () => {
  it('允许一次：SDK 写回 allow + 宿主冻结的入参；进程以 acceptEdits 启动、由本进程应答', async () => {
    const host = hostPort(async (request) =>
      answer('allowed-once', structuredClone(request.input)),
    );
    const { cli, responses } = replaying(ALLOWED.map(wireRequest));
    const adapter = createClaudeAdapter(cli, {});
    const result = await adapter.run(engineTurn(host.port));
    await adapter.dispose?.();
    expect(result.status).toBe('completed');
    expect(host.asked.map((request) => request.category)).toEqual(['command']);
    expect(responses).toHaveLength(1);
    expect(responses[0]).toMatchObject({ behavior: 'allow', updatedInput: ALLOWED[0]!.input });
    expect(responses[0]).not.toHaveProperty('updatedPermissions');
    const args = cli.launches[0]!.args;
    expect(flagValue(args, '--permission-mode')).toBe('acceptEdits');
    expect(flagValue(args, '--permission-prompts')).toBe('host');
    expect(flagValue(args, '--permission-prompt-tool')).toBe('stdio');
  });

  it('四次拒绝：每次 deny、不中断，本轮照常结束；类别按工具归一', async () => {
    const host = hostPort(async () => answer('rejected', null));
    const { cli, responses } = replaying(DENIED.map(wireRequest));
    const adapter = createClaudeAdapter(cli, {});
    const result = await adapter.run(engineTurn(host.port));
    await adapter.dispose?.();
    expect(result.status).toBe('completed');
    expect(host.asked.map((request) => request.category)).toEqual([
      'command',
      'file-write',
      'file-write',
      'file-write',
    ]);
    expect(responses.map((response) => response.behavior)).toEqual([
      'deny',
      'deny',
      'deny',
      'deny',
    ]);
    expect(responses.some((response) => 'interrupt' in response)).toBe(false);
  });

  it('取消审批 = 拒绝本步：deny 不带 interrupt，本轮继续到结束，没有中断控制请求', async () => {
    const host = hostPort(async () => answer('cancelled', null));
    const { cli, responses } = replaying(CANCELLED.map(wireRequest));
    const adapter = createClaudeAdapter(cli, {});
    const result = await adapter.run(engineTurn(host.port));
    await adapter.dispose?.();
    expect(result.status).toBe('completed');
    expect(responses).toEqual([expect.objectContaining({ behavior: 'deny' })]);
    expect(responses[0]).not.toHaveProperty('interrupt');
    expect(cli.processes[0]!.controls.some((control) => control.subtype === 'interrupt')).toBe(
      false,
    );
  });

  it('扩展工具：类别为调用工具，越界记 mcp 来源', async () => {
    const host = hostPort(async () => answer('rejected', null));
    const { cli } = replaying(EXTENSION.map(wireRequest));
    const adapter = createClaudeAdapter(cli, {});
    await adapter.run(engineTurn(host.port));
    await adapter.dispose?.();
    expect(host.asked).toHaveLength(1);
    expect(host.asked[0]).toMatchObject({
      category: 'tool',
      violation: { kind: 'host.tool', provider: 'mcp', tool: 'mcp__protocol_probe__write_fixture' },
    });
  });

  it('程序撤回请求：宿主申请随之撤回，回调在有限轮询内结算且 SDK 仍写回 deny（不返回 null）', async () => {
    const host = hostPort(
      (_request, signal) =>
        new Promise((resolve) => {
          signal.addEventListener('abort', () => resolve(answer('cancelled', null)), {
            once: true,
          });
        }),
    );
    let settled: Record<string, unknown> | undefined;
    const cli = fakeClaudeCli({
      onUser: (process) => {
        void process.request('cli-withdraw', wireRequest(CANCELLED[0]!)).then((response) => {
          settled = record(response.response);
          replyTurn(process, SESSION, '好');
        });
        void vi
          .waitFor(() => expect(host.signals).toHaveLength(1))
          .then(() => process.cancel('cli-withdraw'));
      },
    });
    const adapter = createClaudeAdapter(cli, {});
    const run = adapter.run(engineTurn(host.port));
    await vi.waitFor(() => expect(settled).toBeDefined());
    expect(host.signals[0]!.aborted).toBe(true);
    expect(settled).toMatchObject({ behavior: 'deny' });
    expect((await run).status).toBe('completed');
    await adapter.dispose?.();
  });
});

describe('Claude 向用户提问（E5）经真实 SDK', () => {
  it('AskUserQuestion 经平台提问卡作答：allow，答案按题干回填进 answers', async () => {
    const question = vi.fn(async () => ({ outcome: 'answered' as const, choiceId: '1' }));
    const host = hostPort(
      async () => answer('allowed-once', {}),
      () => true,
      question,
    );
    const input = {
      questions: [
        {
          question: '用哪种格式？',
          header: '格式',
          options: [{ label: '甲' }, { label: '乙' }],
          multiSelect: false,
        },
      ],
    };
    const { cli, responses } = replaying([
      { subtype: 'can_use_tool', tool_name: 'AskUserQuestion', input, tool_use_id: 't-q' },
    ]);
    const adapter = createClaudeAdapter(cli, {});
    await adapter.run(engineTurn(host.port));
    await adapter.dispose?.();
    expect(host.asked).toEqual([]);
    expect(question).toHaveBeenCalledTimes(1);
    expect(responses).toEqual([
      expect.objectContaining({
        behavior: 'allow',
        updatedInput: { ...input, answers: { '用哪种格式？': '乙' } },
      }),
    ]);
  });
});

describe('Claude 越界询问档：不出卡就拒绝的那些', () => {
  it('流程类工具：deny，不申请', async () => {
    const host = hostPort(async () => answer('allowed-once', {}));
    const { cli, responses } = replaying([
      { subtype: 'can_use_tool', tool_name: 'ExitPlanMode', input: {}, tool_use_id: 't-q' },
    ]);
    const adapter = createClaudeAdapter(cli, {});
    await adapter.run(engineTurn(host.port));
    await adapter.dispose?.();
    expect(host.asked).toEqual([]);
    expect(responses).toEqual([expect.objectContaining({ behavior: 'deny' })]);
  });

  it('会话已不归本插件：deny，不申请', async () => {
    const host = hostPort(
      async () => answer('allowed-once', {}),
      () => false,
    );
    const { cli, responses } = replaying(ALLOWED.map(wireRequest));
    const adapter = createClaudeAdapter(cli, {});
    await adapter.run(engineTurn(host.port));
    await adapter.dispose?.();
    expect(host.asked).toEqual([]);
    expect(responses).toEqual([expect.objectContaining({ behavior: 'deny' })]);
  });

  it('两轮之间（没有在跑的轮次）到来的请求：deny，不申请', async () => {
    const host = hostPort(async () => answer('allowed-once', {}));
    const { cli } = replaying([]);
    const adapter = createClaudeAdapter(cli, {});
    await adapter.run(engineTurn(host.port));
    const response = await cli.processes[0]!.request('cli-late', wireRequest(ALLOWED[0]!));
    await adapter.dispose?.();
    expect(host.asked).toEqual([]);
    expect(record(response.response)).toMatchObject({ behavior: 'deny' });
  });

  it('本轮没有申请端口：自动拒绝档的进程不能复用，换一个由本进程应答的进程', async () => {
    const host = hostPort(async () => answer('rejected', null));
    const { cli } = replaying([]);
    const adapter = createClaudeAdapter(cli, {});
    await adapter.run(engineTurn(undefined));
    await adapter.run({ ...engineTurn(host.port), sessionId: SESSION });
    await adapter.dispose?.();
    const sessions = cli.launches.filter((launch) => launch.args.includes('--input-format'));
    expect(sessions.map((launch) => flagValue(launch.args, '--permission-prompts'))).toEqual([
      'none',
      'host',
    ]);
  });
});

describe('放行后的执行结果回报', () => {
  it('允许一次之后，同一 toolUseID 的工具结果回报一次执行记录', async () => {
    const allowed = answer('allowed-once', ALLOWED[0]!.input);
    const host = hostPort(async () => allowed);
    const request = wireRequest(ALLOWED[0]!);
    const { cli } = replaying([request], (process) => {
      process.send({
        type: 'user',
        message: {
          role: 'user',
          content: [{ type: 'tool_result', tool_use_id: request.tool_use_id, is_error: false }],
        },
        parent_tool_use_id: null,
        session_id: SESSION,
      });
      replyTurn(process, SESSION, '好');
    });
    const adapter = createClaudeAdapter(cli, {});
    await adapter.run(engineTurn(host.port));
    await adapter.dispose?.();
    expect(allowed.recordExecution).toHaveBeenCalledTimes(1);
    expect(allowed.recordExecution).toHaveBeenCalledWith({ ok: true });
  });
});
