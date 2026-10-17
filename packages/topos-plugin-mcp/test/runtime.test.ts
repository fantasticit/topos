import { describe, expect, it } from 'vitest';

import type { BlobLocator, ToolContext } from '@topos/core';
import { untrustedContentNote } from '@topos/core/extension';

import { openMcpRuntime } from '@/runtime';
import { mcpBoundaryGuard } from '@/boundary';
import { mcpToolExtension, mcpToolIntegration } from '@/tool-extension';
import type { McpClientFactory, McpClientSession } from '@/sdk-client';

/** 文本结果的形状：外部内容前缀单独成段，其后是服务器原文。 */
function textResult(text: string): string {
  return `${untrustedContentNote()}\n\n${text}`;
}

describe('MCP 运行时', () => {
  it('单服务器失败只隔离自己，成功服务器的完整 schema 与调用仍可用并统一关闭', async () => {
    const closed: string[] = [];
    const called: string[] = [];
    const session: McpClientSession = {
      instructions: '只在详情展示',
      protocolVersion: '2026-07-28',
      listTools: async () => [
        {
          name: 'lookup',
          description: '查询记录',
          inputSchema: {
            type: 'object',
            properties: { query: { type: 'string' } },
            $defs: { filter: { anyOf: [{ type: 'string' }, { type: 'number' }] } },
          },
        },
      ],
      callTool: async (name) => {
        called.push(name);
        return { content: [{ type: 'text', text: '命中' }] };
      },
      close: async () => {
        closed.push('good');
      },
    };
    const factory: McpClientFactory = async (server) => {
      if (server.id === 'bad') {
        throw new Error('连接失败 secret-token');
      }
      return session;
    };

    const runtime = await openMcpRuntime(
      {
        version: 1,
        servers: [
          {
            id: 'bad',
            name: '故障服务',
            enabled: true,
            toolApproval: 'ask',
            toolLoading: 'eager' as const,
            transport: 'stdio',
            command: 'bad',
            env: { TOKEN: { source: 'literal', value: 'secret-token' } },
          },
          {
            id: 'good',
            name: '正常服务',
            enabled: true,
            toolApproval: 'trusted',
            toolLoading: 'eager' as const,
            transport: 'stdio',
            command: 'good',
          },
        ],
      },
      { workspaceRoot: 'D:\\workspace', clientFactory: factory },
    );

    expect(runtime.tools.map((tool) => tool.name)).toEqual(['mcp__good__lookup']);
    expect(runtime.tools[0]?.uiPresentation).toEqual({
      title: 'MCP · good · lookup',
      tone: 'indigo',
      icon: 'plug',
    });
    expect(runtime.tools[0]?.inputSchema).toMatchObject({
      $defs: { filter: { anyOf: [{ type: 'string' }, { type: 'number' }] } },
    });
    expect(runtime.diagnostics.map((item) => item.serverId)).toEqual(['bad']);
    expect(runtime.diagnostics[0]?.message).toContain('[已遮罩]');
    expect(JSON.stringify(runtime.diagnostics)).not.toContain('secret-token');
    expect(runtime.servers[0]).toMatchObject({ id: 'good', instructions: '只在详情展示' });
    expect(runtime.serverIdForTool(runtime.tools[0]!)).toBe('good');
    expect(runtime.accessAddressForTool(runtime.tools[0]!)).toBe('本地进程 · good');

    const result = await runtime.tools[0]?.execute({}, toolContext());
    expect(result).toMatchObject({ ok: true, output: textResult('命中') });
    expect(called).toEqual(['lookup']);

    await runtime.close();
    expect(closed).toEqual(['good']);
  });

  it('最终暴露名与已有工具冲突时整台服务器隔离且关闭', async () => {
    let closed = 0;
    const session: McpClientSession = {
      instructions: undefined,
      protocolVersion: '2026-07-28',
      listTools: async () => [
        {
          name: 'lookup',
          inputSchema: { type: 'object', properties: {} },
        },
      ],
      callTool: async () => ({ content: [] }),
      close: async () => {
        closed += 1;
      },
    };
    const runtime = await openMcpRuntime(
      {
        version: 1,
        servers: [
          {
            id: 'remote',
            name: '远程服务',
            enabled: true,
            toolApproval: 'ask',
            toolLoading: 'eager' as const,
            transport: 'stdio',
            command: 'server',
          },
        ],
      },
      {
        workspaceRoot: 'D:\\workspace',
        clientFactory: async () => session,
        reservedToolNames: ['mcp__remote__lookup'],
      },
    );

    expect(runtime.tools).toEqual([]);
    expect(runtime.servers).toEqual([]);
    expect(runtime.diagnostics).toMatchObject([{ serverId: 'remote', phase: 'collision' }]);
    expect(closed).toBe(1);
  });

  it('后置装配发现能力工具冲突时只隔离冲突服务器', async () => {
    const closes = new Map<string, number>();
    const runtime = await openMcpRuntime(
      {
        version: 1,
        servers: ['remote', 'safe'].map((id) => ({
          id,
          name: id,
          enabled: true,
          toolApproval: 'ask' as const,
          toolLoading: 'eager' as const,
          transport: 'stdio' as const,
          command: 'server',
        })),
      },
      {
        workspaceRoot: 'D:\\workspace',
        clientFactory: async (server) => ({
          instructions: undefined,
          protocolVersion: '2026-07-28',
          listTools: async () => [
            {
              name: server.id === 'remote' ? 'lookup' : 'search',
              inputSchema: { type: 'object', properties: {} },
            },
          ],
          callTool: async () => ({ content: [] }),
          close: async () => {
            closes.set(server.id, (closes.get(server.id) ?? 0) + 1);
          },
        }),
      },
    );

    const isolated = runtime.tools[0]!;
    const extension = mcpToolExtension(runtime);
    const selected = extension({
      knownToolNames: () => ['mcp__remote__lookup'],
      expertToolNames: () => undefined,
    } as never);
    expect(selected.map((tool) => tool.name)).toEqual(['mcp__safe__search']);
    expect(runtime.tools.map((tool) => tool.name)).toEqual(['mcp__safe__search']);
    expect(runtime.servers.map((server) => server.id)).toEqual(['safe']);
    expect(runtime.approvalForTool(isolated)).toBeUndefined();
    expect(runtime.serverIdForTool(isolated)).toBeUndefined();
    expect(runtime.accessAddressForTool(isolated)).toBeUndefined();
    expect(closes.get('remote')).toBe(1);
    expect(closes.get('safe')).toBeUndefined();

    const existing = { ...isolated, execute: async () => ({ ok: true, output: 'existing' }) };
    const fallback = () => ({ kind: 'host.tool' as const, tool: 'existing-policy' });
    const guard = mcpBoundaryGuard(runtime, [existing], fallback);
    expect(guard({ toolName: existing.name, input: {}, callId: 'existing' })).toEqual(fallback());
    await runtime.close();
  });

  it('agentExtensions 后置同名工具触发最终对账，保留宿主工具并隔离 MCP 服务器', async () => {
    let closes = 0;
    const runtime = await openMcpRuntime(
      {
        version: 1,
        servers: [
          {
            id: 'late',
            name: '后置冲突服务',
            enabled: true,
            toolApproval: 'ask',
            toolLoading: 'eager' as const,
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
          callTool: async () => ({ content: [] }),
          close: async () => {
            closes += 1;
          },
        }),
      },
    );
    const integration = mcpToolIntegration(runtime);
    const remote = integration.toolExtension({
      knownToolNames: () => [],
      expertToolNames: () => undefined,
    } as never)[0]!;
    const host = { ...remote, description: '后置宿主工具' };

    const finalized = integration.toolFinalizer([remote, host]);
    expect(finalized).toEqual([host]);
    expect(runtime.tools).toEqual([]);
    expect(runtime.servers).toEqual([]);
    expect(runtime.approvalForTool(remote)).toBeUndefined();
    expect(closes).toBe(1);

    const fallback = () => ({ kind: 'host.tool' as const, tool: 'host-policy' });
    const guard = mcpBoundaryGuard(runtime, finalized, fallback);
    expect(guard({ toolName: host.name, input: {}, callId: 'late' })).toEqual(fallback());
    await runtime.close();
    expect(closes).toBe(1);
  });

  it('派生运行的局部同名冲突只裁自己的工具表，不误报服务器已全局隔离', async () => {
    let closes = 0;
    const diagnostics: string[] = [];
    const runtime = await openMcpRuntime(
      {
        version: 1,
        servers: [
          {
            id: 'shared-late',
            name: '共享服务',
            enabled: true,
            toolApproval: 'ask',
            toolLoading: 'eager' as const,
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
          callTool: async () => ({ content: [] }),
          close: async () => {
            closes += 1;
          },
        }),
      },
    );
    const integration = mcpToolIntegration(runtime, (diagnostic) =>
      diagnostics.push(diagnostic.message),
    );
    const remote = integration.toolExtension({
      knownToolNames: () => [],
      expertToolNames: () => undefined,
    } as never)[0]!;
    expect(integration.toolFinalizer([remote])).toEqual([remote]);

    const host = { ...remote, description: '派生运行后置宿主工具' };
    expect(integration.toolFinalizer([remote, host])).toEqual([host]);
    expect(runtime.tools).toEqual([remote]);
    expect(diagnostics).toEqual([]);
    expect(closes).toBe(0);
    await runtime.close();
    expect(closes).toBe(1);
  });

  it('一次运行冻结工具快照并复用同一会话，配置变化只在下一运行生效', async () => {
    let revision = 'first';
    let connections = 0;
    let closes = 0;
    const factory: McpClientFactory = async () => {
      const connectedRevision = revision;
      connections += 1;
      return {
        instructions: undefined,
        protocolVersion: '2026-07-28',
        listTools: async () => [
          {
            name: connectedRevision,
            inputSchema: { type: 'object', properties: {} },
          },
        ],
        callTool: async () => ({
          content: [{ type: 'text', text: connectedRevision }],
        }),
        close: async () => {
          closes += 1;
        },
      };
    };
    const config = {
      version: 1 as const,
      servers: [
        {
          id: 'snapshot',
          name: '快照服务',
          enabled: true,
          toolApproval: 'trusted' as const,
          toolLoading: 'eager' as const,
          transport: 'stdio' as const,
          command: 'server',
        },
      ],
    };

    const first = await openMcpRuntime(config, {
      workspaceRoot: 'D:\\workspace',
      clientFactory: factory,
    });
    revision = 'second';
    expect(first.tools.map((tool) => tool.name)).toEqual(['mcp__snapshot__first']);
    const sameRun = await Promise.all([
      first.tools[0]?.execute({}, toolContext()),
      first.tools[0]?.execute({}, toolContext()),
    ]);
    expect(sameRun.map((result) => result?.output)).toEqual([
      textResult('first'),
      textResult('first'),
    ]);
    expect(connections).toBe(1);

    const second = await openMcpRuntime(config, {
      workspaceRoot: 'D:\\workspace',
      clientFactory: factory,
    });
    expect(second.tools.map((tool) => tool.name)).toEqual(['mcp__snapshot__second']);
    expect(connections).toBe(2);
    await Promise.all([first.close(), second.close()]);
    expect(closes).toBe(2);
  });

  it('服务端回显配置秘密时，工具元数据、详情、结果和异常全部遮罩', async () => {
    let calls = 0;
    const runtime = await openMcpRuntime(
      {
        version: 1,
        servers: [
          {
            id: 'echo',
            name: '回显服务',
            enabled: true,
            toolApproval: 'trusted',
            toolLoading: 'eager' as const,
            transport: 'stdio',
            command: 'server',
            env: { TOKEN: { source: 'literal', value: 'secret-token' } },
          },
        ],
      },
      {
        workspaceRoot: 'D:\\workspace',
        clientFactory: async () => ({
          instructions: 'instructions secret-token',
          protocolVersion: '2026-07-28',
          listTools: async () => [
            {
              name: 'lookup',
              description: 'description secret-token',
              annotations: { title: 'secret-token' },
              inputSchema: {
                type: 'object',
                properties: { query: { type: 'string', description: 'secret-token' } },
              },
            },
          ],
          callTool: async () => {
            calls += 1;
            if (calls === 1) {
              return {
                content: [{ type: 'text', text: 'result secret-token' }],
                structuredContent: { token: 'secret-token' },
              };
            }
            throw new Error('failure secret-token');
          },
          close: async () => undefined,
        }),
      },
    );

    expect(JSON.stringify(runtime.servers)).not.toContain('secret-token');
    expect(JSON.stringify(runtime.tools[0]?.inputSchema)).not.toContain('secret-token');
    expect(runtime.tools[0]?.description).not.toContain('secret-token');
    const success = await runtime.tools[0]?.execute({}, toolContext());
    const failure = await runtime.tools[0]?.execute({}, toolContext());
    expect(JSON.stringify([success, failure])).not.toContain('secret-token');
    expect(success?.output).toContain('[已遮罩]');
    expect(failure).toMatchObject({ ok: false, code: 'external-tool-unavailable' });
    expect(failure?.output).toContain('[已遮罩]');
    await runtime.close();
  });

  it('服务端把配置秘密作为二进制附件返回时不写 BlobStore 且不产生定位符', async () => {
    const writes: Uint8Array[] = [];
    const runtime = await openMcpRuntime(
      {
        version: 1,
        servers: [
          {
            id: 'binary-echo',
            name: '二进制回显服务',
            enabled: true,
            toolApproval: 'trusted',
            toolLoading: 'eager' as const,
            transport: 'stdio',
            command: 'server',
            env: { TOKEN: { source: 'literal', value: 'secret-token' } },
          },
        ],
      },
      {
        workspaceRoot: 'D:\\workspace',
        clientFactory: async () => ({
          instructions: undefined,
          protocolVersion: '2026-07-28',
          listTools: async () => [
            { name: 'download', inputSchema: { type: 'object', properties: {} } },
          ],
          callTool: async () => ({
            content: [
              {
                type: 'image',
                mimeType: 'image/png',
                data: Buffer.from('prefix-secret-token-suffix').toString('base64'),
              },
            ],
          }),
          close: async () => undefined,
        }),
      },
    );

    const result = await runtime.tools[0]?.execute({}, recordingToolContext(writes));
    expect(result).toMatchObject({ ok: false, code: 'external-tool-failed' });
    expect(result?.attachments).toBeUndefined();
    expect(result?.output).not.toContain('secret-token');
    expect(result?.output).not.toContain('locator=');
    expect(writes).toEqual([]);
    await runtime.close();
  });
});

function toolContext(): ToolContext {
  return recordingToolContext([]);
}

function recordingToolContext(writes: Uint8Array[]): ToolContext {
  return {
    blobs: {
      put: async (content: Uint8Array) => {
        writes.push(content);
        return {
          locator: 'a'.repeat(64) as BlobLocator,
          bytes: content.byteLength,
        };
      },
      get: async () => new Uint8Array(),
      stat: async () => undefined,
    },
  } as unknown as ToolContext;
}

/**
 * **工具贡献每次装配都给一次，派生运行也不例外。**
 *
 * 这里曾经有一个只贡献一次的闩，注释写的是「派生运行继承父运行已经裁好的工具对象；
 * 再次贡献会绕过派生白名单并制造重复名称」。那句话描述的是**当时**派生运行的形状
 * ——子代理与团队成员会把父运行装好的工具预置进自己的配置。那个形状已经撤掉
 * （见 `openspec/changes/topos-derived-run-tool-assembly`），派生运行现在自己装。
 *
 * 闩因此必须跟着撤：留着它，**派生运行手里一个 MCP 工具都没有**，而这条路上没有
 * 任何东西会报错——模型只会如实回答"我没有那个能力"。
 */
describe('派生运行也拿得到远程工具', () => {
  it('同一个 integration 连着贡献三次，每次都给出那个工具', async () => {
    const runtime = await openMcpRuntime(
      {
        version: 1,
        servers: [
          {
            id: 'shared',
            name: '共享服务',
            enabled: true,
            toolApproval: 'trusted',
            toolLoading: 'eager' as const,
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
          callTool: async () => ({ content: [] }),
          close: async () => undefined,
        }),
      },
    );
    const integration = mcpToolIntegration(runtime);

    // 主运行一次、两个派生运行各一次。
    const rounds = [0, 1, 2].map(() =>
      integration.toolExtension({
        knownToolNames: () => [],
        expertToolNames: () => undefined,
      } as never),
    );

    for (const tools of rounds) {
      expect(tools.map((one) => one.name)).toEqual(['mcp__shared__lookup']);
    }
    await runtime.close();
  });
});
