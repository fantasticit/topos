/**
 * P3-D：Claude Code 的 `canUseTool` 归一成中性权限申请；答复按平台给的范围回单次或本会话（E1）。
 *
 * 回调签名与答复形状出自已装 SDK 0.3.333 的 `sdk.d.ts`：`CanUseTool`（246 行起）、
 * `PermissionResult`（2723 行）。这里只核对归一与答复两张表；经真实 SDK 的回放契约在
 * `claude-permission-replay.test.ts`。
 */
import path from 'node:path';
import { tmpdir } from 'node:os';

import { describe, expect, it, vi } from 'vitest';

import type { PluginPermissionAnswer } from '@topos/plugin-node-api';

import type { ProviderPermissionPort, ProviderTurn } from '@/ports.js';
import { engineProfile, externalEngineOf } from '@/engine/engines.js';
import {
  askClaudePermission,
  claudeAsksHost,
  claudePermissionRequest,
  claudePermissionResult,
  type ClaudePermissionCall,
} from '@/providers/claude-permission.js';
import { claudeSessionOptions } from '@/providers/claude-session.js';

const cwd = path.join(tmpdir(), 'p3d-workspace');
const outside = path.join(tmpdir(), 'p3d-outside', 'note.txt');

function call(
  toolName: string,
  input: Record<string, unknown>,
  options: Partial<ClaudePermissionCall['options']> = {},
): ClaudePermissionCall {
  return {
    toolName,
    input,
    cwd,
    generation: 3,
    options: {
      signal: new AbortController().signal,
      toolUseID: 'toolu-1',
      requestId: 'req-1',
      ...options,
    },
  };
}

function answer(
  decision: PluginPermissionAnswer['decision'],
  input: unknown,
): PluginPermissionAnswer {
  return {
    decision,
    cause: 'answered',
    modelText: `模型说明-${decision}`,
    input,
    recordExecution: vi.fn(async () => 'recorded' as const),
  };
}

function port(
  reply: (signal: AbortSignal) => Promise<PluginPermissionAnswer>,
  owned = true,
): ProviderPermissionPort & { readonly ask: ReturnType<typeof vi.fn> } {
  return {
    owned: () => owned,
    ask: vi.fn(async (_request, signal: AbortSignal) => reply(signal)),
    question: vi.fn(async () => ({ outcome: 'unavailable' as const })),
  };
}

describe('canUseTool → 中性申请（类别按已批标题，越界按原生事实）', () => {
  it.each([
    ['Bash', { command: 'ls' }, 'command', 'command.exact'],
    ['PowerShell', { command: 'Get-ChildItem' }, 'command', 'command.exact'],
    ['Write', { file_path: outside, content: 'x' }, 'file-write', 'path.outside'],
    [
      'Edit',
      { file_path: outside, old_string: 'a', new_string: 'b' },
      'file-write',
      'path.outside',
    ],
    ['NotebookEdit', { notebook_path: outside, new_source: 'x' }, 'file-write', 'path.outside'],
    ['WebFetch', { url: 'https://127.0.0.1:8443/a', prompt: 'p' }, 'network', 'network.egress'],
    ['WebSearch', { query: 'q' }, 'network', 'tool.side-effect'],
    ['mcp__probe__write', {}, 'tool', 'host.tool'],
    ['Agent', { prompt: 'p' }, 'tool', 'tool.unknown-side-effect'],
  ])('%s → 类别 %s、越界 %s', (toolName, input, category, kind) => {
    const request = claudePermissionRequest(call(toolName, input));
    expect(request?.category).toBe(category);
    expect(request?.violation.kind).toBe(kind);
    expect(request?.toolName).not.toBe(toolName);
    expect(request?.input).toBe(input);
  });

  it('关联键带进程代与 toolUseID；命令越界带原命令与工作目录', () => {
    const request = claudePermissionRequest(call('Bash', { command: 'touch /x' }))!;
    expect(request.callId).toBe('3:toolu-1');
    expect(request.violation).toMatchObject({ command: 'touch /x', cwd });
  });

  it('写入：经符号链接越界时取原生给的 blockedPath；工作区内（受保护文件等）只记写副作用', () => {
    const linked = claudePermissionRequest(
      call('Write', { file_path: path.join(cwd, 'link', 'a.txt') }, { blockedPath: outside }),
    )!;
    expect(linked.violation).toEqual({
      kind: 'path.outside',
      path: outside,
      workspaceRoot: cwd,
      access: 'write',
    });
    const inside = claudePermissionRequest(call('Write', { file_path: path.join(cwd, 'a.txt') }))!;
    expect(inside.violation).toEqual({ kind: 'tool.side-effect', tool: 'Write', effect: 'write' });
  });

  it('出网带主机；扩展工具记 mcp 来源；其余工具带入参摘要', () => {
    const fetch = claudePermissionRequest(call('WebFetch', { url: 'https://127.0.0.1:8443/a' }))!;
    expect(fetch.violation).toMatchObject({ host: '127.0.0.1', port: 8443, protocol: 'https' });
    const mcp = claudePermissionRequest(
      call('mcp__probe__write', {}, { mcpServer: { name: 'probe', source: 'sdk' } }),
    )!;
    expect(mcp.violation).toMatchObject({ provider: 'mcp', tool: 'mcp__probe__write' });
    const other = claudePermissionRequest(call('Agent', { prompt: 'p' }))!;
    expect(other.violation).toMatchObject({ inputHash: expect.stringMatching(/^[0-9a-f]{64}$/) });
  });

  it.each(['AskUserQuestion', 'ExitPlanMode', 'EnterPlanMode'])(
    '提问与流程类工具 %s 不是权限申请：不归一',
    (toolName) => {
      expect(claudePermissionRequest(call(toolName, {}))).toBeUndefined();
    },
  );
});

describe('宿主结局 → PermissionResult（只回单次范围）', () => {
  it('允许一次：allow + 宿主冻结的那份入参，不带 updatedPermissions', () => {
    const frozen = { command: 'ls' };
    const result = claudePermissionResult(answer('allowed-once', frozen));
    expect(result).toEqual({
      behavior: 'allow',
      updatedInput: frozen,
      decisionClassification: 'user_temporary',
    });
  });

  it('本会话授权的命令：allow + 同一整条命令的会话级规则', () => {
    const frozen = { command: 'pnpm test' };
    const result = claudePermissionResult(
      { ...answer('allowed-once', frozen), scope: 'session' },
      'Bash',
    );
    expect(result).toEqual({
      behavior: 'allow',
      updatedInput: frozen,
      updatedPermissions: [
        {
          type: 'addRules',
          rules: [{ toolName: 'Bash', ruleContent: 'pnpm test' }],
          behavior: 'allow',
          destination: 'session',
        },
      ],
      decisionClassification: 'user_permanent',
    });
  });

  it('本会话授权的非命令类：allow，不回原生规则（由平台的会话级授权放行后续申请）', () => {
    const frozen = { file_path: outside, content: 'x' };
    const result = claudePermissionResult(
      { ...answer('allowed-once', frozen), scope: 'session' },
      'Write',
    );
    expect(result).toEqual({
      behavior: 'allow',
      updatedInput: frozen,
      decisionClassification: 'user_permanent',
    });
  });

  it.each(['rejected', 'cancelled', 'unavailable'] as const)(
    '%s：deny 且不中断本轮（取消审批 = 拒绝本步）',
    (decision) => {
      const result = claudePermissionResult(answer(decision, {}));
      expect(result.behavior).toBe('deny');
      expect(result).not.toHaveProperty('interrupt');
      expect(result).not.toHaveProperty('updatedPermissions');
    },
  );
});

describe('askClaudePermission：任何路径都给出答复，不返回 null', () => {
  it('允许一次经宿主出卡，SDK 的 signal 原样交给宿主', async () => {
    const host = port(async () => answer('allowed-once', { command: 'ls' }));
    const native = call('Bash', { command: 'ls' });
    const result = await askClaudePermission(host, native);
    expect(result.behavior).toBe('allow');
    expect(host.ask).toHaveBeenCalledTimes(1);
    expect(host.ask.mock.calls[0]![1]).toBe(native.options.signal);
  });

  it.each(['ExitPlanMode', 'EnterPlanMode'])('流程类工具 %s 直接拒绝，不出卡', async (tool) => {
    const host = port(async () => answer('allowed-once', {}));
    const result = await askClaudePermission(host, call(tool, {}));
    expect(result.behavior).toBe('deny');
    expect(host.ask).not.toHaveBeenCalled();
    expect(host.question).not.toHaveBeenCalled();
  });

  it('提问工具形状不对：deny，不出卡', async () => {
    const host = port(async () => answer('allowed-once', {}));
    const result = await askClaudePermission(host, call('AskUserQuestion', {}));
    expect(result.behavior).toBe('deny');
    expect(host.question).not.toHaveBeenCalled();
  });

  it('会话归属不符或没有申请端口：拒绝，不出卡', async () => {
    const host = port(async () => answer('allowed-once', {}), false);
    expect((await askClaudePermission(host, call('Bash', { command: 'ls' }))).behavior).toBe(
      'deny',
    );
    expect(host.ask).not.toHaveBeenCalled();
    expect((await askClaudePermission(undefined, call('Bash', { command: 'ls' }))).behavior).toBe(
      'deny',
    );
  });

  it('宿主抛错（归属已失、形状不合法、端口已失效）：拒绝', async () => {
    const host = port(async () => {
      throw new Error('PLUGIN_SESSION_NOT_OWNED');
    });
    const result = await askClaudePermission(host, call('Bash', { command: 'ls' }));
    expect(result).toMatchObject({ behavior: 'deny' });
  });
});

describe('档位：越界询问档与自动档、且本轮带申请端口时才经宿主询问', () => {
  const claude = externalEngineOf('claude-cli')!;
  const ask = port(async () => answer('rejected', {}));
  const turn = (overrides: Partial<ProviderTurn>, withPort = true): ProviderTurn => ({
    profile: engineProfile(claude, 'claude-opus-4-8'),
    cwd,
    prompt: '',
    signal: new AbortController().signal,
    emit: async () => undefined,
    access: { level: 'workspace-write' },
    ...(withPort ? { permission: ask } : {}),
    ...overrides,
  });

  it.each<[string, Partial<ProviderTurn>, boolean, boolean]>([
    ['越界询问 + 端口', {}, true, true],
    ['越界询问无端口', {}, false, false],
    // P3-E：原生 auto 拿不准的经宿主卡（「必要时仍需确认」）。
    ['自动档 + 端口', { access: { level: 'workspace-write', nativeReview: true } }, true, true],
    ['自动档无端口', { access: { level: 'workspace-write', nativeReview: true } }, false, false],
    ['只读（Claude 不声明）', { access: { level: 'read-only' } }, true, false],
    ['完全放行', { access: { level: 'full' } }, true, false],
  ])('%s', (_name, overrides, withPort, expected) => {
    expect(claudeAsksHost(turn(overrides, withPort))).toBe(expected);
  });

  it('询问时：acceptEdits（实测只放行工作区内编辑）+ 由本进程应答 + 回调；否则自动拒绝且无回调', () => {
    const spawn = vi.fn();
    const canUseTool = vi.fn();
    const asking = claudeSessionOptions(turn({}), {}, undefined, spawn, canUseTool);
    expect(asking).toMatchObject({ permissionMode: 'acceptEdits', permissionPrompts: 'host' });
    expect(asking.canUseTool).toBe(canUseTool);
    const silent = claudeSessionOptions(turn({}, false), {}, undefined, spawn, canUseTool);
    expect(silent).toMatchObject({ permissionMode: 'acceptEdits', permissionPrompts: 'none' });
    expect(silent.canUseTool).toBeUndefined();
  });

  it('自动档询问时：原生 auto 不变，拿不准的由本进程应答 + 回调', () => {
    const auto: Partial<ProviderTurn> = {
      access: { level: 'workspace-write', nativeReview: true },
    };
    const canUseTool = vi.fn();
    const asking = claudeSessionOptions(turn(auto), {}, undefined, vi.fn(), canUseTool);
    expect(asking).toMatchObject({ permissionMode: 'auto', permissionPrompts: 'host' });
    expect(asking.canUseTool).toBe(canUseTool);
  });
});
