import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import type { ModelTransport } from '@topos/core';
import { parseToposPluginManifest } from '@topos/plugin-contract';
import type { ToposPluginModule } from '@topos/plugin-node-api';
import companions from '@test-plugin/companions';
import team from '@test-plugin/team';
import work from '@test-plugin/work';
import subagent from '@test-plugin/subagent';
import { saveBuiltinTool } from '@/builtin-tools.js';
import { dispatchControl } from '@/control.js';
import { installPluginCatalog } from '@/plugin-catalog-rpc.js';
import { openWorkspace, provisionModel } from '@host-test/support.js';
import { withLocalHost } from '@host-test/local-host-fixture.js';
import { startRuntimePlugins } from '@host-test/runtime-plugins.js';

function entry(name: string, module: ToposPluginModule) {
  return {
    manifest: parseToposPluginManifest(
      readFileSync(path.resolve('..', `topos-plugin-${name}`, 'package.json'), 'utf8'),
    ),
    activate: module.activate,
  };
}
type Companion = {
  id: string;
  name: string;
  revision: number;
  canonicalSessionId: string;
  toolNames?: string[];
};
type ToolItem = { id: string; available: boolean; toolNames: string[] };
const COMMAND_TOOL = process.platform === 'win32' ? 'PowerShell' : 'Bash';

it('真实控制入口关闭命令后经 host 装配进入模型的工具表被裁剪，隔离且可恢复', async () => {
  const fixture = await startRuntimePlugins([
    entry('work', work),
    entry('subagent', subagent),
    entry('team', team),
    entry('companions', companions),
  ]);
  const requests: string[][] = [];
  const transport: ModelTransport = {
    id: 'capabilities-acceptance',
    async *stream(request) {
      requests.push((request.tools ?? []).map((tool) => tool.name));
      yield { type: 'message_start', messageId: `reply-${requests.length}` };
      yield { type: 'text_delta', text: '已核对' };
      yield { type: 'stop', reason: 'end_turn' };
      yield {
        type: 'usage',
        usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
      };
    },
  };
  try {
    await withLocalHost(
      async (host) => {
        installPluginCatalog(host, fixture.runtime.catalog, fixture.runtime);
        await provisionModel(host);
        await openWorkspace(host);
        let nextId = 0;
        const rpc = async (method: string, params: Record<string, unknown>) => {
          const result = await dispatchControl(host, {
            jsonrpc: '2.0',
            id: ++nextId,
            method,
            params,
          });
          if ('error' in result) {
            throw new Error(JSON.stringify(result.error));
          }
          return result.result;
        };
        const call = (method: string, params: Record<string, unknown> = {}) =>
          rpc('plugin.call', {
            pluginId: '@topos/plugin-companions',
            method,
            params: { workspaceId: 'w1', ...params },
          });
        const sidebar = (await call('companions.sidebar')) as { items: { key: string }[] };
        let a = (await call('companions.get', { id: sidebar.items[0]!.key })) as Companion;
        const b = (await call('companions.create', {
          name: '独立伙伴',
          requestId: 'second',
        })) as Companion;
        const catalog = (await call('companions.tools')) as ToolItem[];
        expect(catalog.find((one) => one.id === COMMAND_TOOL)?.available).toBe(true);
        expect(a.toolNames).toBeUndefined();
        const run = async (sessionId: string) => {
          const count = requests.length;
          await host.submit(sessionId, '核对可用工具', 'workspace-write');
          await vi.waitFor(() => {
            expect(requests).toHaveLength(count + 1);
            expect(host.sessions.get(sessionId)?.phase).toBe('idle');
          });
          return requests.at(-1)!;
        };
        expect(await run(a.canonicalSessionId)).toContain(COMMAND_TOOL);
        a = (await call('companions.update', {
          id: a.id,
          name: a.name,
          expectedRevision: a.revision,
          requestId: 'disable',
          tools: catalog
            .filter((one) => one.available && one.id !== COMMAND_TOOL)
            .flatMap((one) => one.toolNames),
        })) as Companion;
        const restricted = await run(a.canonicalSessionId);
        expect(restricted).not.toContain(COMMAND_TOOL);
        expect(restricted).toContain('ask_user');
        expect(await run(b.canonicalSessionId)).toContain(COMMAND_TOOL);
        await host.createSession('ordinary', 'w1');
        expect(await run('ordinary')).toContain(COMMAND_TOOL);
        a = (await call('companions.get', { id: a.id })) as Companion;
        expect(a.toolNames).not.toContain(COMMAND_TOOL);
        a = (await call('companions.update', {
          id: a.id,
          name: a.name,
          expectedRevision: a.revision,
          requestId: 'restore',
          tools: null,
        })) as Companion;
        expect(a.toolNames).toBeUndefined();
        expect(await run(a.canonicalSessionId)).toContain(COMMAND_TOOL);
        a = (await call('companions.update', {
          id: a.id,
          name: a.name,
          expectedRevision: a.revision,
          requestId: 'empty',
          tools: [],
        })) as Companion;
        expect(await run(a.canonicalSessionId)).toEqual([]);
        a = (await call('companions.update', {
          id: a.id,
          name: a.name,
          expectedRevision: a.revision,
          requestId: 'only-command',
          tools: [COMMAND_TOOL],
        })) as Companion;
        await saveBuiltinTool(host, 'w1', 'user', 0, COMMAND_TOOL, false);
        const disabled = (await call('companions.tools')) as ToolItem[];
        expect(disabled.find((one) => one.id === COMMAND_TOOL)?.available).toBe(false);
        expect(await run(a.canonicalSessionId)).toEqual([]);
        await expect(
          call('companions.update', {
            id: b.id,
            name: b.name,
            expectedRevision: b.revision,
            requestId: 'global-bypass',
            tools: [COMMAND_TOOL],
          }),
        ).rejects.toThrow();
        await call('companions.update', {
          id: a.id,
          name: a.name,
          expectedRevision: a.revision,
          requestId: 'restore-while-disabled',
          tools: null,
        });
        expect(await run(a.canonicalSessionId)).not.toContain(COMMAND_TOOL);
      },
      {
        pluginContributions: fixture.runtime.registry,
        transport,
        // 不执行命令；沙箱能力探测使用确定性接缝，其余为真实运行入口。
        sandbox: {
          confine: (argv) => ({
            backend: 'fixture',
            argv,
            enforcement: 'full',
            denialSignatures: [],
            runnerFailureRules: [],
          }),
        },
      },
    );
  } finally {
    vi.restoreAllMocks();
    await fixture.dispose();
  }
}, 30_000);
