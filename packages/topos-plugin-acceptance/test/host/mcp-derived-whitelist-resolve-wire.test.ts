/**
 * **派生运行解析专家时认得 MCP 的内部名，并拿到收窄的入口**——走生产接线，不手造配置。
 *
 * `mcp-derived-runtime-wire` 用 `childAgentConfig` / `memberAgentConfig` 手造派生配置，
 * 专家是直接递进去的、从不经过「声明了未注册的工具」那道校验。产线上两条路都先解析专家：
 *
 *  - 子代理：`subagentAgentExtension` → `createSubagentSuite`，名字表是
 *    `expertWhitelistNamesOf(父运行工具表, 父运行配置)`；
 *  - 团队成员：`createMemberStarter` → `entryOf`，名字表是
 *    `expertWhitelistNamesOf(团长工具表, 团长配置)`。
 *
 * 两处任何一处漏掉配置（插件声明的白名单词表随之丢失），白名单写 `mcp__shared__lookup`
 * 的专家就整个派不出去。判据落在派生运行**真的拿到**的那件入口上：只承载写到的那一件。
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
  type BlobLocator,
  type ConfinedArgv,
  type ExpertSource,
  type ModelStreamChunk,
  type ModelTransport,
  type ProcessRunResult,
  type RunContext,
  type SandboxSeam,
  type Tool,
  type ToolContext,
  type TransportRequest,
} from '@topos/core';
import { mcpGatewayToolName, mcpToolIntegration, openMcpRuntime } from '@topos/plugin-mcp';
import { SUBAGENT_CONFIG_KEY, subagentAgentExtension } from '@topos/plugin-subagent';
import {
  TEAM_CONFIG_KEY,
  createMemberRegistry,
  createMemberStarter,
  memberAssignee,
  teamAgentExtension,
  teamToolExtension,
} from '@topos/plugin-team';
import {
  WORK_CONFIG_KEY,
  workAgentExtension,
  workStoreFor,
  workToolExtension,
  type WorkItem,
} from '@topos/plugin-work';

const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()?.();
  }
});

const GATEWAY = mcpGatewayToolName('shared');
const REMOTE_NAMES = ['lookup', 'erase'] as const;

const EXPERTS: ExpertSource = {
  load: async (name) =>
    name === 'remote-user'
      ? JSON.stringify({
          name: 'remote-user',
          description: '只调用显式允许的远程工具',
          tools: ['Read', 'mcp__shared__lookup'],
          tier: 'fast',
          mode: 'read-only',
        })
      : null,
  list: async () => ['remote-user'],
};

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

/** 每次请求都直接收尾；记下请求，派生运行那一次的工具表就在里面。 */
function recordingTransport(): ModelTransport & { readonly requests: TransportRequest[] } {
  const requests: TransportRequest[] = [];
  return {
    id: 'recording',
    requests,
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      requests.push(request);
      yield { type: 'message_start', messageId: `m${String(requests.length)}` };
      yield { type: 'text_delta', text: '做完了' };
      yield { type: 'stop', reason: 'end_turn' };
      yield { type: 'usage', usage: USAGE };
    },
  };
}

async function runContext(transport: ModelTransport): Promise<RunContext> {
  const home = fs.mkdtempSync(path.join(tmpdir(), 'topos-mcp-resolve-'));
  const process_ = createProcessContext({
    home,
    sandbox: FAKE_SANDBOX,
    runner: FAKE_RUNNER,
    searchRunner: FAKE_RUNNER,
    transport,
  });
  const workspace = await openWorkspaceContext(process_, { userId: 'u1', workspaceId: 'w1' });
  const run = beginRun(openSessionContext(workspace, { sessionId: 's1' }), { runId: 'r1' });
  fs.mkdirSync(workspace.scope.root, { recursive: true });
  cleanups.push(async () => {
    run.dispose();
    workspace.dispose();
    process_.dispose();
    await rm(home, { recursive: true, force: true });
  });
  return run;
}

async function sharedRuntime() {
  const runtime = await openMcpRuntime(
    {
      version: 1,
      servers: [
        {
          id: 'shared',
          name: '共享服务',
          enabled: true,
          toolApproval: 'trusted',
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
        listTools: async () =>
          REMOTE_NAMES.map((name) => ({
            name,
            inputSchema: { type: 'object' as const, properties: {} },
          })),
        callTool: async () => ({ content: [{ type: 'text', text: 'ok' }] }),
        close: async () => undefined,
      }),
    },
  );
  cleanups.push(() => runtime.close());
  return runtime;
}

const BASE = {
  bashTool: false,
  modelName: 'test-model',
  deploymentMode: 'workspace-write',
  requiredEnforcement: 'full',
  shell:
    process.platform === 'win32'
      ? ['C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', '-Command']
      : ['/bin/sh', '-c'],
} as const;

/** 入口描述里的名字索引：与某件远程工具同名的那些行。 */
function indexOf(description: string | undefined): readonly string[] {
  return (description ?? '')
    .split('\n')
    .filter((line) => (REMOTE_NAMES as readonly string[]).includes(line));
}

function toolContext(): ToolContext {
  return {
    blobs: {
      put: async (content: Uint8Array) => ({
        locator: 'a'.repeat(64) as BlobLocator,
        bytes: content.byteLength,
      }),
      get: async () => new Uint8Array(),
      stat: async () => undefined,
    },
  } as unknown as ToolContext;
}

async function until(label: string, ready: () => boolean): Promise<void> {
  const started = Date.now();
  while (!ready()) {
    if (Date.now() - started > 20_000) {
      throw new Error(`等「${label}」超时`);
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

describe('派生运行经生产接线解析写了 MCP 内部名的专家', () => {
  it('子代理：subagent_start 派得出去，子运行请求里的入口只承载写到的那一件', async () => {
    const transport = recordingTransport();
    const run = await runContext(transport);
    const integration = mcpToolIntegration(await sharedRuntime());
    const config = integration.configure({
      ...BASE,
      extensions: {
        [WORK_CONFIG_KEY]: {},
        [SUBAGENT_CONFIG_KEY]: { experts: EXPERTS, lifecycleId: 'life-1', newId: () => 'sub-1' },
      },
      toolExtensions: [workToolExtension()],
      agentExtensions: [workAgentExtension(), subagentAgentExtension()],
    }) as AgentConfig;
    const agent = createAgent(run, config);
    const start = agent.tools.find((one) => one.name === 'subagent_start');

    const started = await start?.execute(
      { expert: 'remote-user', task: '查一下' },
      agent.toolContext,
    );
    expect(started?.ok).toBe(true);

    await until('子代理发出第一次模型请求', () => transport.requests.length > 0);
    const gateway = transport.requests[0]?.tools?.find((one) => one.name === GATEWAY);
    expect(indexOf(gateway?.description)).toEqual(['lookup']);
    // 等子代理收场再拆夹具：它还在写自己的会话日志。
    const wait = agent.tools.find((one) => one.name === 'subagent_wait');
    await wait?.execute({}, agent.toolContext);
  });

  it('团队成员：成员起得来，拿到的入口只承载写到的那一件', async () => {
    const run = await runContext(recordingTransport());
    const integration = mcpToolIntegration(await sharedRuntime());
    const team = {
      name: 'delivery',
      description: '交付团队',
      leader: 'planner',
      members: [{ name: '核查', expert: 'remote-user' }],
      charter: '把这次交付做完',
    };
    const base = integration.configure({
      ...BASE,
      extensions: {
        [WORK_CONFIG_KEY]: {},
        [TEAM_CONFIG_KEY]: { actor: { team: 'delivery', role: 'leader' }, config: team },
      },
      toolExtensions: [workToolExtension(), teamToolExtension()],
      agentExtensions: [workAgentExtension(), teamAgentExtension()],
    }) as AgentConfig;
    const leader = createAgent(run, base);
    const store = workStoreFor(run, base);
    if (store === undefined) {
      throw new Error('没装上工作项存储，用例什么都没测到');
    }
    const created = await store.apply([
      {
        kind: 'create',
        item: {
          id: 'w-核查',
          title: '核查',
          status: 'in_progress',
          scope: 'session',
          assignee: memberAssignee('delivery', '核查'),
          origin: { kind: 'model' },
        } as WorkItem,
      },
    ]);
    const item = created.ok ? created.items.find((one) => one.id === 'w-核查') : undefined;
    if (item === undefined) {
      throw new Error('没建出成员工作项');
    }
    const starter = createMemberStarter(run, base, {
      members: createMemberRegistry(),
      inheritedTools: leader.tools,
      experts: EXPERTS,
    });

    const started = await starter(item, { emit: () => undefined });
    const gateway = started.tools.find((one: Tool) => one.name === GATEWAY);

    expect(indexOf(gateway?.description)).toEqual(['lookup']);
    expect(await gateway?.execute({ action: 'call', tool: 'erase' }, toolContext())).toMatchObject({
      ok: false,
      code: 'invalid-input',
    });
    await started.done;
  });
});
