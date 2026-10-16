/**
 * **入口工具的 `describe` 不经审批，`call` 照旧经审批。**
 *
 * `describe` 只读连接时已取回的说明与入参——eager 形态下这些文字本来就在工具表里，
 * 无需审批。它若弹卡，卡上的目标是服务器级匹配器，用户选「始终允许」就留下整台服务器的
 * 放行。判据走真实 `createAgent` → `agent.gate`（审批模式由策略运行时给出），四格：
 * 标准 / 严格模式 × `ask` / `trusted` 服务器，每格里 `describe` 零张卡、同一入口 `call` 一张卡。
 */
import fs from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  beginRun,
  createAgent,
  createProcessContext,
  openSessionContext,
  openWorkspaceContext,
  type AgentConfig,
  type ConfinedArgv,
  type ModelStreamChunk,
  type ModelTransport,
  type PermissionRequest,
  type ProcessRunResult,
  type SandboxSeam,
  type Tool,
  type TransportRequest,
} from '@topos/core';
import {
  mcpBoundaryGuard,
  mcpGatewayToolName,
  mcpToolIntegration,
  openMcpRuntime,
  type McpRuntime,
} from '@topos/plugin-mcp';

const disposers: (() => Promise<void> | void)[] = [];

afterEach(async () => {
  while (disposers.length > 0) {
    await disposers.pop()?.();
  }
});

const FAKE_SANDBOX: SandboxSeam = {
  confine(argv: readonly string[]): ConfinedArgv {
    return {
      backend: 'fake',
      argv: ['fake-confine', ...argv],
      enforcement: 'full',
      denialSignatures: ['Operation not permitted'],
      runnerFailureRules: [],
    };
  },
};

const FAKE_RUNNER = {
  run: (): Promise<ProcessRunResult> =>
    Promise.resolve({
      exitCode: 0,
      stdout: '',
      stderr: '',
      timedOut: false,
      outputTruncated: false,
    }),
};

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };
const GATEWAY = mcpGatewayToolName('notes');

/** 第一轮调一次入口工具，第二轮收尾。 */
function callingTransport(input: unknown): ModelTransport {
  let turns = 0;
  return {
    id: 'calling',
    async *stream(_request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      turns += 1;
      yield { type: 'message_start', messageId: `m${String(turns)}` };
      if (turns > 1) {
        yield { type: 'text_delta', text: '好' };
        yield { type: 'stop', reason: 'end_turn' };
      } else {
        yield { type: 'tool_call_start', callId: 'c1', name: GATEWAY };
        yield { type: 'tool_call_input_delta', callId: 'c1', partialJson: JSON.stringify(input) };
        yield { type: 'tool_call_end', callId: 'c1' };
        yield { type: 'stop', reason: 'tool_use' };
      }
      yield { type: 'usage', usage: USAGE };
    },
  };
}

async function runtimeOf(toolApproval: 'ask' | 'trusted'): Promise<McpRuntime> {
  const runtime = await openMcpRuntime(
    {
      version: 1,
      servers: [
        {
          id: 'notes',
          name: '笔记',
          enabled: true,
          toolApproval,
          transport: 'stdio',
          command: 'server',
        },
      ],
    },
    {
      workspaceRoot: 'D:\\workspace',
      clientFactory: async () => ({
        instructions: undefined,
        protocolVersion: '2026-07-28',
        listTools: async () => [
          { name: 'lookup', inputSchema: { type: 'object', properties: {} } },
        ],
        callTool: async () => ({ content: [{ type: 'text', text: 'ok' }] }),
        close: async () => undefined,
      }),
    },
  );
  disposers.push(() => runtime.close());
  return runtime;
}

/** 主运行跑一轮，返回这一轮发出的审批请求。 */
async function permissionsOf(
  runtime: McpRuntime,
  mode: 'standard' | 'strict',
  input: unknown,
): Promise<readonly PermissionRequest[]> {
  const home = fs.mkdtempSync(path.join(tmpdir(), 'topos-mcp-describe-'));
  const process_ = createProcessContext({
    home,
    sandbox: FAKE_SANDBOX,
    runner: FAKE_RUNNER,
    searchRunner: FAKE_RUNNER,
    transport: callingTransport(input),
  });
  const workspace = await openWorkspaceContext(process_, { userId: 'u1', workspaceId: 'w1' });
  const run = beginRun(openSessionContext(workspace, { sessionId: 's1' }), { runId: 'r1' });
  fs.mkdirSync(workspace.scope.root, { recursive: true });
  disposers.push(async () => {
    run.dispose();
    workspace.dispose();
    process_.dispose();
    await rm(home, { recursive: true, force: true });
  });
  const permissions: PermissionRequest[] = [];
  const config = {
    bashTool: false,
    modelName: 'test-model',
    deploymentMode: 'workspace-write',
    requiredEnforcement: 'full',
    shell:
      process.platform === 'win32'
        ? ['C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', '-Command']
        : ['/bin/sh', '-c'],
    toolExtensions: [mcpToolIntegration(runtime).toolExtension],
    boundaryForTools: (tools: readonly Tool[]) => mcpBoundaryGuard(runtime, tools),
    approvalPolicy: { load: async () => ({ mode, modeSource: 'user-default', rules: [] }) },
    permission: async (request: PermissionRequest) => {
      permissions.push(request);
      return { type: 'permission', decision: 'rejected' };
    },
  } as unknown as AgentConfig;
  await createAgent(run, config).start({ input: [{ kind: 'text', text: '开始' }] as never });
  return permissions;
}

describe('MCP 入口 describe 免审批', () => {
  it.each([
    ['standard', 'ask'],
    ['standard', 'trusted'],
    ['strict', 'ask'],
    ['strict', 'trusted'],
  ] as const)('%s 模式、%s 服务器：describe 不出卡，同一入口 call 出卡', async (mode, approval) => {
    const runtime = await runtimeOf(approval);

    const described = await permissionsOf(runtime, mode, { action: 'describe', tools: ['lookup'] });
    const called = await permissionsOf(runtime, mode, { action: 'call', tool: 'lookup' });

    expect(described).toEqual([]);
    expect(called).toHaveLength(1);
  });
});
