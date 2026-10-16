/**
 * **官方 MCP 插件的主运行与派生运行共用同一个客户端会话。**
 *
 * ## 判据换过一次，这里写清为什么
 *
 * 它曾经断的是「派生配置里那个工具**就是**主运行那个对象」——那是当时实现的副产物：
 * `childAgentConfig` 会把父运行装好的工具对象预置进 `config.tools`。那个形状已经撤掉
 * （见 `openspec/changes/topos-derived-run-tool-assembly`），派生运行现在自己装，
 * 于是对象同一性不再成立——**而它本来也不是这条用例要证的东西**。
 *
 * 真正要证的是名字里那句话：无论谁调，落到的是**同一个客户端会话**。因此这一份
 * 从组合根装起（真的 `createAgent`、真的 `mcpToolIntegration`），三次调用分别从
 * **主运行、子代理、团队成员各自装配出来的工具表**里取工具发出，再看连接数与调用数。
 *
 * ## 为什么必须走 `createAgent`，不能只调 `toolExtension`
 *
 * 这一份的价值全在"派生装配那条路真的把 MCP 工具装进去了"。只调三次
 * `integration.toolExtension` 的话，测的是那个扩展本身（`@topos/plugin-mcp` 自己的
 * `runtime.test.ts` 已经守着它），而 `childAgentConfig` / `memberAgentConfig` /
 * `expertScoped` 整条链一个字都没碰——那条链上的任何变异都不会让它红。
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
  createToolSuite,
  expertWhitelistNamesOf,
  openSessionContext,
  openWorkspaceContext,
  resolveExpertConfig,
  type AgentConfig,
  type ConfinedArgv,
  type ModelStreamChunk,
  type ModelTransport,
  type PermissionRequest,
  type ProcessRunResult,
  type TransportRequest,
  type BlobLocator,
  type SandboxSeam,
  type Tool,
  type ToolContext,
} from '@topos/core';
import {
  mcpBoundaryGuard,
  mcpGatewayToolName,
  mcpToolIntegration,
  openMcpRuntime,
  type McpClientFactory,
} from '@topos/plugin-mcp';
import { childAgentConfig } from '@topos/plugin-subagent';
import { memberAgentConfig } from '@topos/plugin-team';

const disposers: (() => void)[] = [];
const homes: string[] = [];

afterEach(async () => {
  while (disposers.length > 0) {
    disposers.pop()?.();
  }
  await Promise.all(homes.splice(0).map((home) => rm(home, { recursive: true, force: true })));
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

const NEVER_ASKED: ModelTransport = {
  id: 'never-asked',
  // eslint-disable-next-line require-yield
  async *stream() {
    throw new Error('这条用例只装配、不跑模型');
  },
};

async function runContext(transport: ModelTransport = NEVER_ASKED) {
  const home = fs.mkdtempSync(path.join(tmpdir(), 'topos-mcp-derived-'));
  homes.push(home);
  const process_ = createProcessContext({
    home,
    sandbox: FAKE_SANDBOX,
    runner: FAKE_RUNNER,
    searchRunner: FAKE_RUNNER,
    transport,
  });
  const workspace = await openWorkspaceContext(process_, { userId: 'u1', workspaceId: 'w1' });
  const session = openSessionContext(workspace, { sessionId: 's1' });
  const run = beginRun(session, { runId: `r${String(homes.length)}` });
  fs.mkdirSync(workspace.scope.root, { recursive: true });
  disposers.push(() => {
    run.dispose();
    workspace.dispose();
    process_.dispose();
  });
  return run;
}

describe('MCP 派生运行共享', () => {
  it('主运行、显式白名单子代理与团队成员调用同一个客户端会话', async () => {
    let connections = 0;
    let calls = 0;
    let closes = 0;
    const called: string[] = [];
    const factory: McpClientFactory = async () => {
      connections += 1;
      return {
        instructions: undefined,
        protocolVersion: '2026-07-28',
        listTools: async () => [
          { name: 'lookup', inputSchema: { type: 'object', properties: {} } },
          { name: 'erase', inputSchema: { type: 'object', properties: {} } },
        ],
        callTool: async (name) => {
          called.push(name);
          calls += 1;
          return { content: [{ type: 'text', text: 'ok' }] };
        },
        close: async () => {
          closes += 1;
        },
      };
    };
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
      { workspaceRoot: 'D:\\workspace', clientFactory: factory },
    );
    /*
     * **白名单写的是那件远程工具的名字，拿到的是服务器的入口工具。**
     *
     * 服务器缺省按需加载（design §二 2.3）：工具表里只有 `mcp_shared` 一件，而专家
     * 配置是可移植数据，里面写的仍是 `mcp__shared__lookup`。两者之间由插件自己对上：
     * 它的工具贡献读 `expertToolNames()`（这次运行的白名单），只交出承载写到的那几件
     * 的入口；入口名经 `optionalExpertToolNames` 过出口裁剪。这条用例因此同时守着
     * 「派生装配不丢 MCP 工具」「白名单真的递到了派生运行的工具贡献」与「写一件只给一件」。
     */
    const declaredName = 'mcp__shared__lookup';
    const toolName = mcpGatewayToolName('shared');
    const expert = {
      name: 'remote-user',
      description: '只调用显式允许的远程工具',
      mode: 'read-only',
      tier: 'fast',
      toolNames: [declaredName],
    };
    /*
     * 走 `configure` 而不是手拼 `extraTools` / `toolExtensions`——产线的运行附件
     * （`run.ts`）并进配置的就是这一份：工具贡献、终裁、白名单词表与入口名。
     */
    const integration = mcpToolIntegration(runtime);
    const base = {
      bashTool: false,
      modelName: 'test-model',
      deploymentMode: 'workspace-write',
      requiredEnforcement: 'full',
      shell:
        process.platform === 'win32'
          ? ['C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', '-Command']
          : ['/bin/sh', '-c'],
      ...integration.configure({}),
    } as unknown as AgentConfig;

    const run = await runContext();
    /*
     * **校验那一侧**：子代理与团队成员解析专家时，未注册校验认的名字表是
     * `expertWhitelistNamesOf(工具表, 配置)`（`subagent` 的 `runtime.ts`、`team` 的
     * `member.ts`）。插件声明的词表在里面：写内部名的专家不报「声明了未注册的工具」，
     * 通配展开成那台服务器的全部内部名；词表外的名字照样报。
     */
    const known = expertWhitelistNamesOf(createToolSuite(run, base).tools, base);
    const declare = (tools: readonly string[]) =>
      resolveExpertConfig({ name: expert.name, description: expert.description, tools }, known);
    expect(declare([declaredName]).toolNames).toEqual([declaredName]);
    expect(declare(['mcp__shared__*']).toolNames).toEqual([
      'mcp__shared__erase',
      'mcp__shared__lookup',
    ]);
    expect(() => declare(['mcp__shared__missing'])).toThrow(/mcp__shared__missing/u);

    const child = childAgentConfig(base, expert as never);
    const member = memberAgentConfig(
      base,
      { name: '核查', expert: expert.name } as never,
      expert as never,
      {},
    );

    const remoteOf = (config: AgentConfig): Tool => {
      const found = createAgent(run, config).tools.find((one) => one.name === toolName);
      if (found === undefined) {
        throw new Error('这次装配里没有那个远程工具，用例什么都没测到');
      }
      return found;
    };
    const fromMain = remoteOf(base);
    const fromChild = remoteOf(child);
    const fromMember = remoteOf(member);

    /*
     * **判据是"取得到"，不是"是不是同一个对象"。**
     *
     * `remoteOf` 走的是 `createAgent` → `expertScoped` 整条链，取不到就当场抛——
     * 派生装配那条路上任何一处把 MCP 工具弄丢，这条用例就红。
     *
     * 而对象同一性在这里**恒真且无意义**：MCP 运行时对同一个远程工具发的本来就是
     * 同一个实例（会话共享的本意），与派生配置怎么装无关。断它等于什么都没断。
     */
    // 三次调用落到**同一个**客户端会话：连接只开一次、调用都记在它头上、关一次全关。
    await Promise.all(
      [fromMain, fromChild, fromMember].map((tool) =>
        tool.execute({ action: 'call', tool: 'lookup' }, toolContext()),
      ),
    );
    expect(connections).toBe(1);
    expect(calls).toBe(3);

    /*
     * **写一件只给一件**：白名单只写了 `lookup`，派生运行的入口调不动同一台服务器上的
     * `erase`；主运行没有白名单，两件都调得动。被拒的那两次不得触发远程调用。
     */
    const eraseFrom = (tool: Tool) =>
      tool.execute({ action: 'call', tool: 'erase' }, toolContext());
    expect(await eraseFrom(fromChild)).toMatchObject({ ok: false, code: 'invalid-input' });
    expect(await eraseFrom(fromMember)).toMatchObject({ ok: false, code: 'invalid-input' });
    expect(await eraseFrom(fromMain)).toMatchObject({ ok: true });
    expect(called.filter((name) => name === 'erase')).toEqual(['erase']);
    await runtime.close();
    expect(closes).toBe(1);
  });
});

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

/** 第一轮调一次入口工具（入参由用例给），第二轮收尾；记下每一轮的请求。 */
function callingTransport(
  name: string,
  input: unknown,
): ModelTransport & { readonly requests: TransportRequest[] } {
  const requests: TransportRequest[] = [];
  return {
    id: 'calling',
    requests,
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      requests.push(request);
      yield { type: 'message_start', messageId: `m${String(requests.length)}` };
      if (requests.length > 1) {
        yield { type: 'text_delta', text: '好' };
        yield { type: 'stop', reason: 'end_turn' };
      } else {
        yield { type: 'tool_call_start', callId: 'c1', name };
        yield { type: 'tool_call_input_delta', callId: 'c1', partialJson: JSON.stringify(input) };
        yield { type: 'tool_call_end', callId: 'c1' };
        yield { type: 'stop', reason: 'tool_use' };
      }
      yield { type: 'usage', usage: USAGE };
    },
  };
}

/** 那次入口调用回灌给模型的结果。找不到即 `undefined`。 */
function toolResultOf(
  requests: readonly TransportRequest[],
): { readonly isError?: boolean } | undefined {
  for (const request of requests) {
    for (const message of request.messages) {
      const parts = (message as { content?: readonly unknown[] }).content ?? [];
      for (const part of parts) {
        const one = part as { kind?: string; callId?: string; isError?: boolean };
        if (one.kind === 'tool_result' && one.callId === 'c1') {
          return one;
        }
      }
    }
  }
  return undefined;
}

describe('MCP 收窄入口经真实审批闸门', () => {
  it('ask 服务器：白名单内的 call 出审批卡且卡上是那件工具；被裁掉的名字不出卡、以失败回灌', async () => {
    const called: string[] = [];
    const runtime = await openMcpRuntime(
      {
        version: 1,
        servers: [
          {
            id: 'guarded',
            name: '需审批服务',
            enabled: true,
            toolApproval: 'ask',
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
            { name: 'erase', inputSchema: { type: 'object', properties: {} } },
          ],
          callTool: async (name) => {
            called.push(name);
            return { content: [{ type: 'text', text: 'ok' }] };
          },
          close: async () => undefined,
        }),
      },
    );
    const expert = {
      name: 'remote-user',
      description: '只调用显式允许的远程工具',
      mode: 'read-only',
      tier: 'fast',
      toolNames: ['mcp__guarded__lookup'],
    };
    const permissions: PermissionRequest[] = [];
    const base = {
      bashTool: false,
      modelName: 'test-model',
      deploymentMode: 'workspace-write',
      requiredEnforcement: 'full',
      shell:
        process.platform === 'win32'
          ? ['C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', '-Command']
          : ['/bin/sh', '-c'],
      ...mcpToolIntegration(runtime).configure({}),
      boundaryForTools: (tools: readonly Tool[]) => mcpBoundaryGuard(runtime, tools),
      permission: async (request: PermissionRequest) => {
        permissions.push(request);
        return { type: 'permission', decision: 'rejected' };
      },
    } as unknown as AgentConfig;
    const derived = [
      childAgentConfig(base, expert as never),
      memberAgentConfig(base, { name: '核查', expert: expert.name } as never, expert as never, {}),
    ];
    const gateway = mcpGatewayToolName('guarded');
    const runOnce = async (config: AgentConfig, input: unknown) => {
      const transport = callingTransport(gateway, input);
      const run = await runContext(transport);
      await createAgent(run, config).start({ input: [{ kind: 'text', text: '开始' }] as never });
      return toolResultOf(transport.requests);
    };

    for (const config of derived) {
      permissions.length = 0;
      await runOnce(config, { action: 'call', tool: 'lookup' });
      expect(permissions.map((request) => request.violation)).toMatchObject([
        { kind: 'host.tool', tool: 'mcp__guarded__lookup' },
      ]);

      // 被裁掉的（服务器给的名字与真名两种写法）、arguments 不是对象的：都不出卡、以失败回灌。
      for (const input of [
        { action: 'call', tool: 'erase' },
        { action: 'call', tool: 'mcp__guarded__erase' },
        { action: 'call', tool: 'lookup', arguments: 'x' },
      ]) {
        permissions.length = 0;
        const refused = await runOnce(config, input);
        expect(permissions).toEqual([]);
        expect(refused?.isError).toBe(true);
      }
    }
    expect(called).toEqual([]);
    await runtime.close();
  });
});

/** 一份只够把工具调起来的上下文：这几个远程工具一个字节的 blob 都不碰。 */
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
