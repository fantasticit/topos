import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  readSystemConfig,
  writeSystemConfig,
  type ModelStreamChunk,
  type ModelTransport,
  type TransportRequest,
} from '@topos/core';

import { mcpGatewayToolName } from '@topos/plugin-mcp';

import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';
import { writeSessionSummon } from '@/session-summon.js';
import { openWorkspace, provisionModel, withHost as platformWithHost } from '@host-test/support.js';

import {
  startOfficialPluginRuntimeFixture,
  type OfficialPluginRuntimeFixture,
} from '../fixtures/official-plugin-runtime.js';

let plugins: OfficialPluginRuntimeFixture;

beforeAll(async () => {
  plugins = await startOfficialPluginRuntimeFixture(new Set(['@topos/plugin-mcp']));
});

afterAll(async () => {
  await plugins?.dispose();
});

function transportOf() {
  const requests: TransportRequest[] = [];
  const transport: ModelTransport = {
    id: 'setup-wire',
    async *stream(request): AsyncIterable<ModelStreamChunk> {
      requests.push(request);
      yield { type: 'message_start', messageId: 'm1' };
      yield { type: 'text_delta', text: '完成' };
      yield { type: 'stop', reason: 'end_turn' };
      yield {
        type: 'usage',
        usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
      };
    },
  };
  return { requests, transport };
}

function withHost(
  run: (host: ToposHost) => Promise<void>,
  transport: ModelTransport,
  maxConcurrentRuns?: number,
): Promise<void> {
  return platformWithHost(run, {
    transport,
    ...(maxConcurrentRuns === undefined ? {} : { maxConcurrentRuns }),
    pluginCatalog: plugins.host.catalog,
    pluginContributions: plugins.host.registry,
  });
}

async function prepare(host: ToposHost, sessionId = 'setup') {
  await provisionModel(host);
  await openWorkspace(host);
  await host.createSession(sessionId, 'w1');
  await writeSessionSummon(await host.workspaceOf('w1'), sessionId, {
    provider: 'expert-package',
    id: 'engineering-workflow-skills',
  });
}

function ownerId(): string {
  const owner = plugins.host.catalog.find((entry) =>
    entry.manifest.declares.controls.includes('mcp.activate'),
  );
  if (owner === undefined) {
    throw new Error('MCP control 未进入真实插件目录。');
  }
  return owner.manifest.id;
}

async function pluginCall(host: ToposHost, method: string, params: Record<string, unknown>) {
  const result = await dispatchControl(host, {
    jsonrpc: '2.0',
    id: method,
    method: 'plugin.call',
    params: { pluginId: ownerId(), method, params },
  });
  if ('error' in result) {
    throw new Error(JSON.stringify(result.error));
  }
  return result.result;
}

const SERVER = `const readline = require('node:readline');
readline.createInterface({ input: process.stdin }).on('line', line => {
 const m = JSON.parse(line); if (m.id === undefined) return;
 let result = {};
 if (m.method === 'initialize') result = { protocolVersion: '2024-11-05', capabilities: {tools:{}}, serverInfo:{name:'test', version:'1'} };
 if (m.method === 'tools/list') result = { tools:[{name:'lookup', description:'查找', inputSchema:{type:'object',properties:{}}}] };
 process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,result})+'\\n');
});`;

describe('插件运行准备接入真实队列', () => {
  it('插件配置畸形时归还预算并恢复会话，修正后仍可提交', async () => {
    const { transport } = transportOf();
    await withHost(async (host) => {
      await provisionModel(host);
      await openWorkspace(host);
      await host.createSession('broken', 'w1');
      const current = await readSystemConfig(host.process.docs);
      await writeSystemConfig(host.process.docs, {
        ...current,
        extensions: { ...current.extensions, 'topos.mcp': { version: 99, servers: [] } },
      });

      await expect(host.submit('broken', '第一次', 'workspace-write')).rejects.toThrow();
      expect(host.runBudget.full).toBe(false);
      expect(host.sessions.require('broken').phase).toBe('idle');

      await writeSystemConfig(host.process.docs, {
        ...current,
        extensions: { ...current.extensions, 'topos.mcp': { version: 1, servers: [] } },
      });
      await expect(host.submit('broken', '第二次', 'workspace-write')).resolves.toBeDefined();
      await expect.poll(() => host.sessions.require('broken').phase).toBe('idle');
    }, transport);
  });

  it('等待释放预算；配置完成后原输入只执行一次并取得插件工具', async () => {
    const { requests, transport } = transportOf();
    await withHost(
      async (host) => {
        await prepare(host);
        await host.submit('setup', '执行原始任务', 'workspace-write');
        await expect.poll(() => host.requests.list('setup').length).toBe(1);
        expect(host.runBudget.active).toBe(0);
        expect(requests).toHaveLength(0);
        await host.createSession('independent', 'w1');
        await host.submit('independent', '执行独立任务', 'workspace-write');
        await expect.poll(() => host.sessions.require('independent').phase).toBe('idle');
        const pending = host.requests.list('setup')[0]!;
        expect(pending.request).toMatchObject({
          configuration: {
            pluginId: '@topos/plugin-mcp',
            surfaceId: 'setup-request',
            payload: { service: { serverId: 'search' } },
          },
        });
        await pluginCall(host, 'mcp.upsert', {
          server: {
            id: 'search',
            name: '检索',
            transport: 'stdio',
            command: process.execPath,
            args: ['-e', SERVER],
            toolApproval: 'ask',
          },
        });
        await expect(pluginCall(host, 'mcp.activate', { id: 'search' })).resolves.toMatchObject({
          test: { ok: true },
        });
        expect(
          host.answerRequest('setup', pending.id, {
            type: 'input',
            outcome: 'answered',
            choiceId: 'ready',
          }),
        ).toBe(true);
        await expect.poll(() => requests.length, { timeout: 15_000 }).toBe(2);
        await expect.poll(() => host.sessions.require('setup').phase).toBe('idle');
        // 服务器缺省按需加载：工具表里是入口工具 `mcp_search`，不是 `mcp__search__lookup`。
        expect(requests[1]?.tools?.some((tool) => tool.name === mcpGatewayToolName('search'))).toBe(
          true,
        );
        expect(requests[1]?.tools?.some((tool) => tool.name === 'mcp__search__lookup')).toBe(false);
        expect(JSON.stringify(requests[1])).toContain('执行原始任务');
        expect(
          host.sessions
            .framesAfter('setup', 0)
            .filter((frame) => JSON.stringify(frame).includes('执行原始任务')),
        ).toHaveLength(1);
        expect(host.runBudget.active).toBe(0);
      },
      transport,
      1,
    );
  }, 25_000);

  it('跳过后同一会话不再请求；新会话仍请求且停止后不能恢复', async () => {
    const { requests, transport } = transportOf();
    await withHost(async (host) => {
      await prepare(host);
      await host.submit('setup', '先做可完成的部分', 'workspace-write');
      await expect.poll(() => host.requests.list('setup').length).toBe(1);
      host.answerRequest('setup', host.requests.list('setup')[0]!.id, {
        type: 'input',
        outcome: 'answered',
        choiceId: 'skip',
      });
      await expect.poll(() => requests.length, { timeout: 15_000 }).toBe(1);
      await host.submit('setup', '继续同一会话', 'workspace-write');
      await expect.poll(() => requests.length, { timeout: 15_000 }).toBe(2);
      expect(host.requests.list('setup')).toHaveLength(0);

      await prepare(host, 'setup-new');
      await host.submit('setup-new', '新会话仍需配置', 'workspace-write');
      await expect.poll(() => host.requests.list('setup-new').length).toBe(1);
      const id = host.requests.list('setup-new')[0]!.id;
      host.interruptSession('setup-new');
      await expect.poll(() => host.sessions.require('setup-new').phase).toBe('idle');
      expect(
        host.answerRequest('setup-new', id, {
          type: 'input',
          outcome: 'answered',
          choiceId: 'ready',
        }),
      ).toBe(false);
      expect(requests).toHaveLength(2);
    }, transport);
  }, 25_000);

  it('宿主关闭时释放等待请求，关闭后不得恢复任务', async () => {
    const { requests, transport } = transportOf();
    await withHost(async (host) => {
      await prepare(host);
      await host.submit('setup', '关闭宿主', 'workspace-write');
      await expect.poll(() => host.requests.list('setup').length).toBe(1);
      const id = host.requests.list('setup')[0]!.id;
      host.dispose();
      expect(host.requests.list('setup')).toHaveLength(0);
      expect(
        host.answerRequest('setup', id, {
          type: 'input',
          outcome: 'answered',
          choiceId: 'ready',
        }),
      ).toBe(false);
      expect(requests).toHaveLength(0);
    }, transport);
  });
});
