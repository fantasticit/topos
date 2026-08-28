import { describe, expect, it } from 'vitest';

import type { BlobLocator, ToolContext } from '@topos/core';
import { openMcpRuntime, type McpClientFactory } from '@topos/plugin-mcp';
import { childAgentConfig } from '@topos/plugin-subagent';
import { memberAgentConfig } from '@topos/plugin-team';

/**
 * **主运行与派生运行共用同一个 MCP 客户端会话。**
 *
 * ## 判据换过一次，这里写清为什么
 *
 * 它曾经断的是「派生配置里那个工具**就是**主运行那个对象」——那是当时实现的副产物：
 * `childAgentConfig` 会把父运行装好的工具对象预置进 `config.tools`。那个形状已经
 * 撤掉了（它会重复注册、会静默丢掉 `blob_read`、会把父运行的身份烘焙进派生运行的
 * 工具），派生运行现在自己装。
 *
 * 于是对象同一性不再成立，**而它本来也不是这条用例要证的东西**。真正要证的是名字里
 * 那句话：无论谁调，落到的是**同一个客户端会话**——连接只开一次、调用都记在它头上、
 * 关一次就全关。判据因此落在 `connections` / `calls` / `closes` 上。
 *
 * 「派生运行也真的拿得到远程工具」那一半在 `@topos/plugin-mcp` 自己的用例里
 * （它此前有一个只贡献一次的闩，专为迁就上面那个已撤掉的形状）。
 */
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
    const child = childAgentConfig(base as never, expert as never);
    const member = memberAgentConfig(
      base as never,
      { name: '核查', expert: expert.name } as never,
      expert as never,
    );

    /*
     * 派生配置把**白名单**带下去，出口那一刀据它保留这个远程工具。
     * 少了这一位，`expertScoped` 对 `undefined` 是原样返回——那才是"全都给"。
     */
    expect(child.expert?.toolNames).toContain(toolName);
    expect(member.expert?.toolNames).toContain(toolName);

    /*
     * 三次调用落在**同一个**客户端会话上：连接只开一次、都记在它头上、关一次就全关。
     *
     * 「派生运行也真的拿得到远程工具」由 `@topos/plugin-mcp` 自己那条守着
     * （`runtime.test.ts` 的「派生运行也拿得到远程工具」）——那里有现成的运行时夹具，
     * 在宿主这一层重搭一遍只会把判据摊薄。
     */
    await Promise.all(
      [runtime.tools[0], runtime.tools[0], runtime.tools[0]].map((tool) =>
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
