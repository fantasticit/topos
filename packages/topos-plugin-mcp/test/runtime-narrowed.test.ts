/**
 * 收窄出来的入口在运行时里的生命周期：终裁对账认得它、隔离时它一并失效、
 * 入口名从「专家可选工具」里一并移出。
 *
 * 收窄出来的入口是每次运行新造的对象，不在服务器登记的那份 `tools` 里——
 * 按对象认工具的地方都得换成按归属认，否则它会漏过冲突对账、在隔离之后仍被当成
 * 这台服务器的工具。
 */
import { describe, expect, it } from 'vitest';

import type { Tool, ToolExtensionContext } from '@topos/core';

import { mcpGatewayToolName } from '@/gateway';
import { openMcpRuntime, type McpRuntime } from '@/runtime';
import { mcpToolIntegration } from '@/tool-extension';

const GATEWAY = mcpGatewayToolName('late');

async function runtimeOf(onClose: () => void): Promise<McpRuntime> {
  return openMcpRuntime(
    {
      version: 1,
      servers: [
        {
          id: 'late',
          name: '后置冲突服务',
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
        callTool: async () => ({ content: [] }),
        close: async () => {
          onClose();
        },
      }),
    },
  );
}

function contextOf(expertToolNames: readonly string[] | undefined): ToolExtensionContext {
  return {
    knownToolNames: () => [],
    expertToolNames: () => expertToolNames,
  } as unknown as ToolExtensionContext;
}

describe('收窄出来的入口', () => {
  it('同名后置工具撞上收窄入口：终裁隔离这台服务器、保留宿主工具，而不是留下两件同名', async () => {
    let closes = 0;
    const runtime = await runtimeOf(() => {
      closes += 1;
    });
    const integration = mcpToolIntegration(runtime);
    const [narrowed] = integration.toolExtension(contextOf(['mcp__late__lookup']));
    if (narrowed === undefined || narrowed === runtime.tools[0]) {
      throw new Error('应当拿到一件收窄出来的新入口');
    }
    const host: Tool = { ...narrowed, description: '后置宿主工具' };

    expect(integration.toolFinalizer([narrowed, host])).toEqual([host]);
    expect(runtime.servers).toEqual([]);
    expect(closes).toBe(1);
    await runtime.close();
  });

  it('隔离之后收窄入口一并失效：归属、审批档位与入口身份都不再认它', async () => {
    const runtime = await runtimeOf(() => undefined);
    const integration = mcpToolIntegration(runtime);
    const [narrowed] = integration.toolExtension(contextOf(['mcp__late__lookup']));
    if (narrowed === undefined) {
      throw new Error('应当拿到一件收窄出来的入口');
    }
    expect(runtime.serverIdForTool(narrowed)).toBe('late');

    runtime.isolateServers(['late']);

    expect(runtime.serverIdForTool(narrowed)).toBeUndefined();
    expect(runtime.approvalForTool(narrowed)).toBeUndefined();
    expect(runtime.accessAddressForTool(narrowed)).toBeUndefined();
    expect(runtime.isGatewayTool(narrowed)).toBe(false);
    await runtime.close();
  });

  it('服务器被隔离时它的入口名移出专家可选工具，派生运行拿到的是同一份名单', async () => {
    const runtime = await runtimeOf(() => undefined);
    const integration = mcpToolIntegration(runtime);
    const configured = integration.configure({ optionalExpertToolNames: ['Skill'] });
    const derived = { ...configured };
    expect(configured.optionalExpertToolNames).toEqual(['Skill', GATEWAY]);

    const [whole] = integration.toolExtension(contextOf(undefined));
    integration.toolFinalizer([whole as Tool, { ...(whole as Tool), description: '撞名' }]);

    expect(configured.optionalExpertToolNames).toEqual(['Skill']);
    expect(derived.optionalExpertToolNames).toEqual(['Skill']);
    await runtime.close();
  });
});
