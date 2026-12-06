/**
 * MCP 服务器的连接诊断落盘：连接测试的结果与运行时的失败写进插件自己的状态记录，
 * 设置页重新打开（`mcp.list`）时随配置一起带回；连接配置一改，旧记录不再采信。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createProcessContext, type ProcessContext } from '@topos/core';
import type { PluginControlContext } from '@topos/plugin-node-api';
import { afterEach, describe, expect, it } from 'vitest';

import { mcpControl } from '@/control.js';
import { readMcpConfig } from '@/manage.js';
import { openMcpRuntime } from '@/runtime.js';
import type { McpClientFactory } from '@/sdk-client.js';
import {
  readMcpServerStatuses,
  recordMcpRuntimeStatuses,
  statusRecordingFactory,
} from '@/server-status.js';
import type { McpServerDraft } from '@/types.js';
import { loadMcp } from '@/surface/data/mcp-commands.js';
import { mcpControlIntegrationRoot } from '@/user-scope.js';

const fixtureServer = fileURLToPath(new URL('./fixtures/stdio-server.mjs', import.meta.url));
const opened: Array<{ runtime: ProcessContext; home: string }> = [];

afterEach(async () => {
  for (const entry of opened.splice(0)) {
    entry.runtime.dispose();
    await rm(entry.home, { recursive: true, force: true, maxRetries: 10, retryDelay: 20 });
  }
});

async function contextOf(): Promise<PluginControlContext> {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-mcp-status-'));
  const runtime = createProcessContext({ home, homedir: home });
  opened.push({ runtime, home });
  return {
    home,
    runtime,
    userId: 'local',
    workspaceId: 'workspace',
    workspace: { rootOf: async () => home } as never,
    capabilities: { isEnabled: async () => true },
  };
}

const draft = (command: string): McpServerDraft => ({
  id: 'local',
  name: '本地工具',
  toolApproval: 'ask',
  transport: 'stdio',
  command,
  args: [fixtureServer],
  connectTimeoutMs: 10_000,
  callTimeoutMs: 10_000,
});

type Listed = { statuses?: Record<string, { ok: boolean; diagnostics: unknown[] }> };

describe('MCP 连接诊断落盘', () => {
  it('连接测试的结果在重新读取配置时仍在，改了连接配置后不再采信', async () => {
    const context = await contextOf();
    await mcpControl.handle(context, 'mcp.upsert', { server: draft(process.execPath) });
    await mcpControl.handle(context, 'mcp.test', { id: 'local' });

    const passed = (await mcpControl.handle(context, 'mcp.list', {})) as Listed;
    expect(passed.statuses?.local?.ok).toBe(true);
    // 设置页经数据层读清单：诊断随清单带回，按连接测试结果同形解析。
    const listing = await loadMcp({
      callControl: (method, params) => mcpControl.handle(context, method, { ...params }),
    });
    expect(listing.statuses?.local?.ok).toBe(true);
    expect(listing.statuses?.local?.tools.length).toBeGreaterThan(0);

    await mcpControl.handle(context, 'mcp.upsert', {
      server: draft(path.join(context.home, 'missing-command')),
    });
    const stale = (await mcpControl.handle(context, 'mcp.list', {})) as Listed;
    expect(stale.statuses?.local).toBeUndefined();

    await mcpControl.handle(context, 'mcp.test', { id: 'local' });
    const failed = (await mcpControl.handle(context, 'mcp.list', {})) as Listed;
    expect(failed.statuses?.local?.ok).toBe(false);
    expect(failed.statuses?.local?.diagnostics.length).toBeGreaterThan(0);
  });

  it('运行时连不上记为未通过，重新连上后清掉这条未通过', async () => {
    const context = await contextOf();
    const docs = context.runtime!.docs;
    const root = mcpControlIntegrationRoot(context);
    await mcpControl.handle(context, 'mcp.upsert', { server: draft(process.execPath) });
    const stored = await readMcpConfig(docs);
    const config = { ...stored, servers: stored.servers.map((one) => ({ ...one, enabled: true })) };
    const listed = config.servers.map((one) => ({ ...one, enabled: false }));

    const broken: McpClientFactory = () => Promise.reject(new Error('连接被拒绝'));
    const down = await openMcpRuntime(config, {
      workspaceRoot: context.home,
      clientFactory: broken,
    });
    await recordMcpRuntimeStatuses(docs, root, config, down);
    const afterDown = await readMcpServerStatuses(docs, root, { ...config, servers: listed });
    expect(afterDown.local?.ok).toBe(false);

    const up = await openMcpRuntime(config, { workspaceRoot: context.home });
    try {
      await recordMcpRuntimeStatuses(docs, root, config, up);
    } finally {
      await up.close();
    }
    expect(await readMcpServerStatuses(docs, root, { ...config, servers: listed })).toEqual({});
  });

  it('运行时工具调用在连接层失败时上报遮罩后的原因；调用方已取消的不上报', async () => {
    const reported: string[] = [];
    const failing: McpClientFactory = async () => ({
      instructions: undefined,
      protocolVersion: undefined,
      listTools: async () => [],
      callTool: () => Promise.reject(new Error('连接中断 secret-token')),
      close: async () => undefined,
    });
    const factory = statusRecordingFactory(failing, (_server, message) => reported.push(message));
    const server = {
      id: 'remote',
      name: '远程',
      transport: 'streamable-http' as const,
      url: 'http://127.0.0.1:1/mcp',
      enabled: true,
      toolApproval: 'ask' as const,
      bearer: { source: 'literal' as const, value: 'secret-token' },
    };
    const session = await factory(server, { workspaceRoot: '/' });

    await expect(session.callTool('echo', {}, undefined)).rejects.toThrow();
    const cancelled = new AbortController();
    cancelled.abort();
    await expect(session.callTool('echo', {}, cancelled.signal)).rejects.toThrow();

    expect(reported).toHaveLength(1);
    expect(reported[0]).not.toContain('secret-token');
  });
});
