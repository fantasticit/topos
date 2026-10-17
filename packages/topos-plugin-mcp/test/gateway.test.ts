import { describe, expect, it } from 'vitest';

import type { BlobLocator, Tool, ToolContext } from '@topos/core';
import { toolSubjectOf } from '@topos/core/protocol';
import type { Tool as RemoteTool } from '@modelcontextprotocol/client';

import { mcpBoundaryGuard } from '@/boundary';
import { isMcpGatewayDescribe, mcpGatewayToolName } from '@/gateway';
import { openMcpRuntime, type McpRuntime } from '@/runtime';
import type { McpClientSession } from '@/sdk-client';
import type { McpServerConfig } from '@/types';
import { mcpApprovalMatcher } from '@/workspace-approval';

const SERVER: McpServerConfig = {
  id: 'notes',
  name: '笔记服务',
  enabled: true,
  toolApproval: 'ask',
  transport: 'stdio',
  command: 'server',
  env: { TOKEN: { source: 'literal', value: 'secret-token' } },
};
const LONG_DESCRIPTION = '说'.repeat(64);

interface RecordedCall {
  readonly name: string;
  readonly input: unknown;
}

type RemoteFixture = RemoteTool;

function remoteTools(count: number, description = LONG_DESCRIPTION): RemoteFixture[] {
  return Array.from({ length: count }, (_, index) => ({
    name: `tool_${String(index)}`,
    description: `${description} secret-token`,
    inputSchema: {
      type: 'object' as const,
      properties: { query: { type: 'string', description: 'secret-token' } },
      required: ['query'],
    },
  }));
}

function sessionOf(tools: readonly RemoteFixture[], calls: RecordedCall[]): McpClientSession {
  return {
    instructions: undefined,
    protocolVersion: '2026-07-28',
    listTools: async () => tools,
    callTool: async (name, input) => {
      calls.push({ name, input });
      return { content: [{ type: 'text', text: `${name} secret-token` }] };
    },
    close: async () => undefined,
  };
}

async function runtimeOf(
  server: McpServerConfig,
  tools: readonly RemoteFixture[],
  calls: RecordedCall[] = [],
  reservedToolNames: readonly string[] = [],
): Promise<McpRuntime> {
  return openMcpRuntime(
    { version: 1, servers: [server] },
    {
      workspaceRoot: 'D:\\workspace',
      clientFactory: async () => sessionOf(tools, calls),
      reservedToolNames,
    },
  );
}

function onlyTool(runtime: McpRuntime): Tool {
  const [tool] = runtime.tools;
  if (tool === undefined || runtime.tools.length !== 1) {
    throw new Error(`工具表里应当恰好一件工具，实际 ${String(runtime.tools.length)} 件`);
  }
  return tool;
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

function definitionChars(tool: Tool): number {
  return JSON.stringify({
    name: tool.name,
    description: tool.description,
    inputSchema: tool.inputSchema,
  }).length;
}

describe('按需加载：一台服务器折成一件入口工具', () => {
  it('缺省即按需：工具表只占一件，白名单词表是各件工具的内部名，服务器视图仍列全部工具', async () => {
    const runtime = await runtimeOf(SERVER, remoteTools(3));
    const gateway = onlyTool(runtime);
    const exposed = ['mcp__notes__tool_0', 'mcp__notes__tool_1', 'mcp__notes__tool_2'];

    expect(gateway.name).toBe(mcpGatewayToolName('notes'));
    expect(runtime.whitelistVocabulary()).toEqual(exposed);
    expect(runtime.gatewayToolNames()).toEqual([mcpGatewayToolName('notes')]);
    expect(runtime.servers[0]?.tools).toEqual(exposed);
    expect(runtime.isGatewayTool(gateway)).toBe(true);
    expect(runtime.serverIdForTool(gateway)).toBe('notes');
    expect(runtime.approvalForTool(gateway)).toBe('ask');
    expect(runtime.accessAddressForTool(gateway)).toBe('本地进程 · server');
    expect(gateway.security?.effect).toBe('external');
    await runtime.close();
  });

  it('eager 回到每件远程工具一件，没有入口工具', async () => {
    const runtime = await runtimeOf({ ...SERVER, toolLoading: 'eager' }, remoteTools(3));

    expect(runtime.tools.map((tool) => tool.name)).toEqual([
      'mcp__notes__tool_0',
      'mcp__notes__tool_1',
      'mcp__notes__tool_2',
    ]);
    expect(runtime.tools.every((tool) => !runtime.isGatewayTool(tool))).toBe(true);
    expect(runtime.whitelistVocabulary()).toEqual([]);
    expect(runtime.gatewayToolNames()).toEqual([]);
    await runtime.close();
  });

  it('入口描述是名字索引：每件工具一行、不含各件的说明，体量远小于 eager 全文', async () => {
    const tools = remoteTools(49, '说'.repeat(4_000));
    const deferred = await runtimeOf(SERVER, tools);
    const eager = await runtimeOf({ ...SERVER, toolLoading: 'eager' }, tools);
    const gateway = onlyTool(deferred);
    const lines = gateway.description.split('\n');

    for (const remote of tools) {
      expect(lines).toContain(remote.name);
    }
    expect(gateway.description).not.toContain('说'.repeat(16));
    expect(gateway.description).not.toContain('secret-token');
    const eagerChars = eager.tools.reduce((sum, tool) => sum + definitionChars(tool), 0);
    expect(definitionChars(gateway)).toBeLessThan(eagerChars / 20);
    await Promise.all([deferred.close(), eager.close()]);
  });

  it('describe 返回点名工具的说明与脱敏入参；点到不存在的名字时拒绝并列出可选', async () => {
    const runtime = await runtimeOf(SERVER, remoteTools(2));
    const gateway = onlyTool(runtime);

    const described = await gateway.execute(
      { action: 'describe', tools: ['tool_1', 'mcp__notes__tool_0', 'tool_1'] },
      toolContext(),
    );
    expect(described.ok).toBe(true);
    expect(described.output).toContain(LONG_DESCRIPTION);
    expect(described.output).toContain('"query"');
    expect(described.output).not.toContain('secret-token');
    expect(described.output.split('## ').length - 1).toBe(2);

    const unknown = await gateway.execute({ action: 'describe', tools: ['tool_9'] }, toolContext());
    expect(unknown).toMatchObject({ ok: false, code: 'invalid-input' });
    expect(unknown.output).toContain('tool_0');
    expect(unknown.output).toContain('tool_1');

    const empty = await gateway.execute({ action: 'describe', tools: [] }, toolContext());
    expect(empty).toMatchObject({ ok: false, code: 'invalid-input' });
    await runtime.close();
  });

  it('call 经直接调用形态下的那件工具执行，结果与直接调用逐字相同且已脱敏', async () => {
    const calls: RecordedCall[] = [];
    const tools = remoteTools(2);
    const deferred = await runtimeOf(SERVER, tools, calls);
    const eager = await runtimeOf({ ...SERVER, toolLoading: 'eager' }, tools, calls);
    const gateway = onlyTool(deferred);

    const direct = await eager.tools[0]!.execute({ query: 'x' }, toolContext());
    const relayed = await gateway.execute(
      { action: 'call', tool: 'tool_0', arguments: { query: 'x' } },
      toolContext(),
    );

    expect(relayed).toEqual(direct);
    expect(relayed.output).not.toContain('secret-token');
    expect(relayed.output).toContain('[已遮罩]');
    expect(calls).toEqual([
      { name: 'tool_0', input: { query: 'x' } },
      { name: 'tool_0', input: { query: 'x' } },
    ]);
    await Promise.all([deferred.close(), eager.close()]);
  });

  it('call 也认真名；缺 arguments 按空对象交给工具', async () => {
    const calls: RecordedCall[] = [];
    const runtime = await runtimeOf(SERVER, remoteTools(1), calls);

    const result = await onlyTool(runtime).execute(
      { action: 'call', tool: 'mcp__notes__tool_0' },
      toolContext(),
    );

    expect(result.ok).toBe(true);
    expect(calls).toEqual([{ name: 'tool_0', input: {} }]);
    await runtime.close();
  });

  it('action 缺失或无效、tool 缺失或未知、arguments 不是对象，一律 invalid-input 且不触发远程调用', async () => {
    const calls: RecordedCall[] = [];
    const runtime = await runtimeOf(SERVER, remoteTools(2), calls);
    const gateway = onlyTool(runtime);
    const inputs: unknown[] = [
      {},
      { action: 'list' },
      { action: 'call' },
      { action: 'call', tool: 'tool_9' },
      { action: 'call', tool: 'tool_0', arguments: 'query' },
      'not-an-object',
    ];

    for (const input of inputs) {
      const result = await gateway.execute(input, toolContext());
      expect(result).toMatchObject({ ok: false, code: 'invalid-input' });
      expect(result.output).toContain('tool_0');
    }
    expect(calls).toEqual([]);
    await runtime.close();
  });

  it('审批目标按 input.tool 落到那件工具，与直接调用同一个匹配器；describe 落到服务器级', async () => {
    const runtime = await runtimeOf(SERVER, remoteTools(1));
    const gateway = onlyTool(runtime);
    const target = gateway.security?.target;
    if (target === undefined) {
      throw new Error('入口工具必须声明授权目标');
    }

    expect(target({ action: 'call', tool: 'tool_0' }, toolContext())).toEqual(
      mcpApprovalMatcher(SERVER, 'mcp__notes__tool_0'),
    );
    expect(target({ action: 'describe', tools: ['tool_0'] }, toolContext())).toEqual(
      mcpApprovalMatcher(SERVER),
    );
    // 不存在的名字也按那个名字落目标，不退成服务器级：避免「始终允许」放行整台服务器。
    expect(target({ action: 'call', tool: 'tool_9' }, toolContext())).toEqual(
      mcpApprovalMatcher(SERVER, 'mcp__notes__tool_9'),
    );
    expect(target({ action: 'call', tool: 42 }, toolContext())).toEqual(mcpApprovalMatcher(SERVER));
    await runtime.close();
  });

  it('入口名撞上保留名、或服务器内部重名，整台隔离', async () => {
    const reserved = await runtimeOf(SERVER, remoteTools(1), [], [mcpGatewayToolName('notes')]);
    expect(reserved.tools).toEqual([]);
    expect(reserved.diagnostics).toMatchObject([{ serverId: 'notes', phase: 'collision' }]);

    const [first] = remoteTools(1);
    const duplicated = await runtimeOf(SERVER, [first!, { ...first!, description: '重名' }]);
    expect(duplicated.tools).toEqual([]);
    expect(duplicated.diagnostics).toMatchObject([{ serverId: 'notes', phase: 'collision' }]);
    await Promise.all([reserved.close(), duplicated.close()]);
  });

  it('真造出来的入口经审批边界：call 要审批且卡上写远程工具真名，describe 放行', async () => {
    const runtime = await runtimeOf(SERVER, remoteTools(1));
    const gateway = onlyTool(runtime);
    const guard = mcpBoundaryGuard(runtime, runtime.tools);
    const callInput = { action: 'call', tool: 'tool_0', arguments: { query: 'x' } };

    expect(
      guard({
        callId: 'c1',
        toolName: gateway.name,
        input: callInput,
        target: gateway.security?.target?.(callInput, toolContext()),
      }),
    ).toEqual({
      kind: 'host.tool',
      tool: 'mcp__notes__tool_0',
      scope: 'mcp',
      address: '本地进程 · server',
    });
    expect(
      guard({
        callId: 'c2',
        toolName: gateway.name,
        input: { action: 'describe', tools: ['tool_0'] },
        target: mcpApprovalMatcher(SERVER),
      }),
    ).toBeUndefined();
    await runtime.close();
  });

  it('describe 按只读审批，call 沿用声明的外部副作用', async () => {
    const runtime = await runtimeOf(SERVER, remoteTools(1));
    const security = onlyTool(runtime).security;

    expect(security?.effectOf?.({ action: 'describe', tools: ['tool_0'] })).toBe('read');
    expect(security?.effectOf?.({ action: 'call', tool: 'tool_0' })).toBeUndefined();
    expect(security?.effect).toBe('external');
    await runtime.close();
  });

  it('转录摘要从入参挑远程工具名，其次动作名', async () => {
    const runtime = await runtimeOf(SERVER, remoteTools(1));
    const summary = onlyTool(runtime).uiPresentation?.summary;

    expect(summary).toBeDefined();
    expect(toolSubjectOf(summary!, { action: 'call', tool: 'tool_0' })).toBe('tool_0');
    expect(toolSubjectOf(summary!, { action: 'describe', tools: ['tool_0'] })).toBe('describe');
    await runtime.close();
  });

  it('isMcpGatewayDescribe 只认对象上的 action=describe', () => {
    expect(isMcpGatewayDescribe({ action: 'describe' })).toBe(true);
    expect(isMcpGatewayDescribe({ action: 'call' })).toBe(false);
    expect(isMcpGatewayDescribe('describe')).toBe(false);
    expect(isMcpGatewayDescribe(undefined)).toBe(false);
  });
});

describe('MCP 工具不自报只读网络取用', () => {
  /*
   * `networkAccess: 'read'` 由工具自报、core 不核实，只许与 core 同信任级的代码声明。MCP 工具的
   * 描述与注解来自第三方服务器，不可信：无论哪种加载形态，都不得带出这一格。
   */
  it.each(['eager', 'deferred'] as const)(
    '%s 形态下每件工具的安全声明里都没有 networkAccess',
    async (toolLoading) => {
      const runtime = await runtimeOf({ ...SERVER, toolLoading }, remoteTools(3));

      expect(runtime.tools.length).toBeGreaterThan(0);
      expect(runtime.tools.map((tool) => tool.security?.networkAccess)).toEqual(
        runtime.tools.map(() => undefined),
      );
      await runtime.close();
    },
  );
});
