import { describe, expect, it } from 'vitest';

import type { BlobLocator, ToolContext } from '@topos/core';
import { openMcpRuntime, type McpClientFactory } from '@topos/plugin-mcp';
import { childAgentConfig } from '@topos/plugin-subagent';
import { memberAgentConfig } from '@topos/plugin-team';

describe('MCP 派生运行共享', () => {
  it('主运行、显式白名单子代理与团队成员调用同一个客户端会话', async () => {
    let connections = 0;
    let calls = 0;
    let closes = 0;
    const factory: McpClientFactory = async () => {
      connections += 1;
      return {
        instructions: undefined,
        protocolVersion: '2026-07-28',
        listTools: async () => [
          { name: 'lookup', inputSchema: { type: 'object', properties: {} } },
        ],
        callTool: async () => {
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
    const toolName = 'mcp__shared__lookup';
    const expert = {
      name: 'remote-user',
      description: '只调用显式允许的远程工具',
      mode: 'read-only',
      tier: 'fast',
      toolNames: [toolName],
    };
    const base = { modelName: 'test-model', extraTools: runtime.tools };
    const child = childAgentConfig(base as never, expert as never, {
      inheritedTools: runtime.tools,
    });
    const member = memberAgentConfig(
      base as never,
      { name: '核查', expert: expert.name } as never,
      expert as never,
      { inheritedTools: runtime.tools } as never,
    );

    expect(child.tools?.[0]).toBe(runtime.tools[0]);
    expect(member.tools?.[0]).toBe(runtime.tools[0]);
    await Promise.all(
      [runtime.tools[0], child.tools?.[0], member.tools?.[0]].map((tool) =>
        tool?.execute({}, toolContext()),
      ),
    );
    expect(connections).toBe(1);
    expect(calls).toBe(3);
    await runtime.close();
    expect(closes).toBe(1);
  });
});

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
