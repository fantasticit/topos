/**
 * 入口工具按专家白名单收窄：白名单写一件远程工具，入口就只承载那一件。
 *
 * 判据落在入口的行为上（名字索引、`describe`、`call`、审批目标、审批边界），不落在
 * 文案上。收窄由本插件的工具贡献按 `expertToolNames()`（本次运行的专家白名单）做，
 * 出口裁剪那一段（入口名经 `optionalExpertToolNames` 过出口）由验收包的
 * `mcp-derived-runtime-wire` 从 `createAgent` 装起守着。
 */
import { describe, expect, it } from 'vitest';

import type { BlobLocator, Tool, ToolContext, ToolExtensionContext } from '@topos/core';

import { mcpBoundaryGuard } from '@/boundary';
import { mcpGatewayToolName } from '@/gateway';
import { openMcpRuntime, type McpRuntime } from '@/runtime';
import { mcpToolIntegration } from '@/tool-extension';
import type { McpServerConfig } from '@/types';
import { mcpApprovalMatcher } from '@/workspace-approval';

const SERVER: McpServerConfig = {
  id: 'notes',
  name: '笔记服务',
  enabled: true,
  toolApproval: 'ask',
  transport: 'stdio',
  command: 'server',
};
const REMOTE_NAMES = ['search', 'create', 'remove'] as const;
const GATEWAY = mcpGatewayToolName('notes');

async function runtimeOf(calls: string[]): Promise<McpRuntime> {
  return openMcpRuntime(
    { version: 1, servers: [SERVER] },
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
        callTool: async (name) => {
          calls.push(name);
          return { content: [{ type: 'text', text: name }] };
        },
        close: async () => undefined,
      }),
    },
  );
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

/** 一次运行里本插件交出的工具：白名单是 `toolNames`（`undefined` 即不裁剪的那一档）。 */
function pick(runtime: McpRuntime, toolNames: readonly string[] | undefined): readonly Tool[] {
  const context = {
    knownToolNames: () => [],
    expertToolNames: () => toolNames,
  } as unknown as ToolExtensionContext;
  return mcpToolIntegration(runtime).toolExtension(context);
}

function only(tools: readonly Tool[]): Tool {
  const [tool] = tools;
  if (tool === undefined || tools.length !== 1) {
    throw new Error(`应当恰好拿到一件工具，实际 ${String(tools.length)} 件`);
  }
  return tool;
}

/** 名字索引：描述里与某件远程工具同名的那些行。 */
function indexOf(tool: Tool): readonly string[] {
  return tool.description
    .split('\n')
    .filter((line) => (REMOTE_NAMES as readonly string[]).includes(line));
}

describe('入口工具按专家白名单收窄', () => {
  it('白名单写一件：索引只含它，describe 与 call 别的被拒且不触发远程调用', async () => {
    const calls: string[] = [];
    const runtime = await runtimeOf(calls);
    const gateway = only(pick(runtime, ['mcp__notes__search']));

    expect(gateway.name).toBe(GATEWAY);
    expect(indexOf(gateway)).toEqual(['search']);

    const refusedCall = await gateway.execute({ action: 'call', tool: 'create' }, toolContext());
    const refusedByRealName = await gateway.execute(
      { action: 'call', tool: 'mcp__notes__remove' },
      toolContext(),
    );
    const refusedDescribe = await gateway.execute(
      { action: 'describe', tools: ['create'] },
      toolContext(),
    );
    expect(refusedCall).toMatchObject({ ok: false, code: 'invalid-input' });
    expect(refusedByRealName).toMatchObject({ ok: false, code: 'invalid-input' });
    expect(refusedDescribe).toMatchObject({ ok: false, code: 'invalid-input' });
    expect(calls).toEqual([]);

    const allowed = await gateway.execute({ action: 'call', tool: 'search' }, toolContext());
    expect(allowed.ok).toBe(true);
    expect(calls).toEqual(['search']);
    await runtime.close();
  });

  it('收窄后的入口仍归属那台服务器：审批边界照样拦 call、放行 describe，目标落到那件工具', async () => {
    const runtime = await runtimeOf([]);
    const gateway = only(pick(runtime, ['mcp__notes__search']));
    const callInput = { action: 'call', tool: 'search' };
    const target = gateway.security?.target?.(callInput, toolContext());
    const guard = mcpBoundaryGuard(runtime, [gateway]);

    expect(runtime.isGatewayTool(gateway)).toBe(true);
    expect(runtime.serverIdForTool(gateway)).toBe('notes');
    expect(target).toEqual(mcpApprovalMatcher(SERVER, 'mcp__notes__search'));
    expect(guard({ callId: 'c1', toolName: GATEWAY, input: callInput, target })).toMatchObject({
      kind: 'host.tool',
      tool: 'mcp__notes__search',
    });
    expect(
      guard({
        callId: 'c2',
        toolName: GATEWAY,
        input: { action: 'describe', tools: ['search'] },
        target: mcpApprovalMatcher(SERVER),
      }),
    ).toBeUndefined();
    await runtime.close();
  });

  it('必然失败的调用审批前就被拦下：被裁掉的、不存在的、缺 tool 的 call；成员内的放行', async () => {
    const runtime = await runtimeOf([]);
    const narrowed = only(pick(runtime, ['mcp__notes__search']));
    const [original] = runtime.tools;
    const rejected = (tool: Tool | undefined, input: unknown) => tool?.precheck?.(input)?.code;

    expect(rejected(narrowed, { action: 'call', tool: 'remove' })).toBe('invalid-input');
    expect(rejected(narrowed, { action: 'call', tool: 'mcp__notes__remove' })).toBe(
      'invalid-input',
    );
    expect(rejected(narrowed, { action: 'call' })).toBe('invalid-input');
    expect(rejected(narrowed, { action: 'call', tool: 'search', arguments: 'q' })).toBe(
      'invalid-input',
    );
    expect(rejected(narrowed, { action: 'describe', tools: ['remove'] })).toBe('invalid-input');
    expect(rejected(original, { action: 'call', tool: 'missing' })).toBe('invalid-input');
    expect(rejected(narrowed, { action: 'call', tool: 'search' })).toBeUndefined();
    expect(rejected(original, { action: 'call', tool: 'remove' })).toBeUndefined();
    expect(rejected(narrowed, { action: 'describe', tools: ['search'] })).toBeUndefined();
    await runtime.close();
  });

  it('写全部（通配展开后的形状）、写入口真名或没有白名单：拿到原件，三件都在', async () => {
    const runtime = await runtimeOf([]);
    const [original] = runtime.tools;

    expect(pick(runtime, undefined)).toEqual([original]);

    expect(
      pick(
        runtime,
        REMOTE_NAMES.map((name) => `mcp__notes__${name}`),
      ),
    ).toEqual([original]);
    expect(pick(runtime, [GATEWAY])).toEqual([original]);
    expect(indexOf(only(pick(runtime, [GATEWAY])))).toEqual([...REMOTE_NAMES]);
    await runtime.close();
  });

  it('每次运行各按自己的白名单收窄，互不影响，也不改动原件', async () => {
    const runtime = await runtimeOf([]);
    const [original] = runtime.tools;

    const first = only(pick(runtime, ['mcp__notes__create']));
    const second = only(pick(runtime, ['mcp__notes__remove', 'mcp__notes__search']));

    expect(indexOf(first)).toEqual(['create']);
    expect(indexOf(second)).toEqual(['search', 'remove']);
    expect(indexOf(original as Tool)).toEqual([...REMOTE_NAMES]);
    expect(runtime.tools).toEqual([original]);
    await runtime.close();
  });

  it('一件都没写：拿不到入口', async () => {
    const runtime = await runtimeOf([]);

    expect(pick(runtime, ['mcp__other__search'])).toEqual([]);
    await runtime.close();
  });
});
