import { readFileSync } from 'node:fs';
import path from 'node:path';
import { rm } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { openSessionLog } from '@topos/core';
import { parseToposPluginManifest } from '@topos/plugin-contract';
import type { ToposPluginModule } from '@topos/plugin-node-api';
import companions from '@test-plugin/companions';
import team from '@test-plugin/team';
import work from '@test-plugin/work';
import subagent from '@test-plugin/subagent';
import { dispatchControl } from '@/control.js';
import { installPluginCatalog } from '@/plugin-catalog-rpc.js';
import { archivedSessionKey, isSessionArchived } from '@/archived-sessions.js';
import { openWorkspace } from '@host-test/support.js';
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

it('真实 RPC 恢复误归档主会话，重复打开不重复恢复或问候，目录丢失后更新主会话', async () => {
  const fixture = await startRuntimePlugins([
    entry('work', work),
    entry('subagent', subagent),
    entry('team', team),
    entry('companions', companions),
  ]);
  try {
    await withLocalHost(
      async (host) => {
        installPluginCatalog(host, fixture.runtime.catalog, fixture.runtime);
        await openWorkspace(host);
        let id = 0;
        const rpc = async (method: string, params: Record<string, unknown>) => {
          const result = await dispatchControl(host, { jsonrpc: '2.0', id: ++id, method, params });
          expect(result).not.toHaveProperty('error');
          return 'result' in result ? result.result : undefined;
        };
        const call = (method: string, params = {}) =>
          rpc('plugin.call', {
            pluginId: '@topos/plugin-companions',
            method,
            params,
          });
        const section = (await call('companions.sidebar', { workspaceId: 'w1' })) as {
          items: { key: string; sessionId: string }[];
        };
        const one = section.items[0]!;
        const workspace = await host.workspaceOf('w1');
        // 写入旧版本真实故障状态；不能通过已受保护的归档接口制造。
        await host.process.docs.write(archivedSessionKey(workspace, one.sessionId), '1');
        host.sessions.remove(one.sessionId);
        await call('companions.ensure-main', { id: one.key });
        expect(await isSessionArchived(workspace, one.sessionId)).toBe(false);
        expect(
          await rpc('session.resolve', {
            workspaceId: 'w1',
            sessionId: one.sessionId,
          }),
        ).toMatchObject({ sessionId: one.sessionId });
        await call('companions.ensure-main', { id: one.key });
        const attention = (await rpc('task.attention.snapshot', {})) as {
          items: { ref: { sessionId: string } }[];
        };
        expect(attention.items.map((item) => item.ref.sessionId)).not.toContain(one.sessionId);
        expect(
          await rpc('task.inbox.complete', { workspaceId: 'w1', sessionId: one.sessionId }),
        ).toMatchObject({ action: 'marked-read' });
        const records = await openSessionLog({
          store: workspace.events,
          sessionId: one.sessionId,
        }).records();
        expect(records.filter((r) => r.value.type === 'assistant.message')).toHaveLength(1);
        expect(
          records.filter(
            (r) => r.value.type === 'extension' && r.value.extType === 'topos.session.restored',
          ),
        ).toHaveLength(1);
        expect(
          await dispatchControl(host, {
            jsonrpc: '2.0',
            id: ++id,
            method: 'session.archive',
            params: { sessionId: one.sessionId },
          }),
        ).toMatchObject({ error: { data: { code: 'SESSION_PERSISTENT' } } });
        expect(await isSessionArchived(workspace, one.sessionId)).toBe(false);
        expect(host.sessions.get(one.sessionId)).toBeDefined();
        // 启动迁移不依赖用户点击，沿宿主真实后台服务装配恢复旧标记。
        await host.process.docs.write(
          archivedSessionKey(workspace, one.sessionId),
          JSON.stringify({ archivedAt: 2 }),
        );
        host.sessions.remove(one.sessionId);
        host.startPluginBackgroundServices();
        await host.setPluginBackgroundServicesEnabled(
          new Set(fixture.runtime.registry.activePlugins().map((plugin) => plugin.id)),
        );
        expect(await isSessionArchived(workspace, one.sessionId)).toBe(false);
        expect(
          await rpc('session.resolve', { workspaceId: 'w1', sessionId: one.sessionId }),
        ).toMatchObject({ sessionId: one.sessionId });
        host.sessions.remove(one.sessionId);
        await rm(host.process.layout.session(host.userId, 'w1', one.sessionId).dir, {
          recursive: true,
        });
        const replacement = (await call('companions.ensure-main', { id: one.key })) as {
          sessionId: string;
        };
        expect(replacement.sessionId).not.toBe(one.sessionId);
        expect(await call('companions.get', { id: one.key })).toMatchObject({
          canonicalSessionId: replacement.sessionId,
        });
        await call('companions.ensure-main', { id: one.key });
        expect(
          (
            await openSessionLog({
              store: workspace.events,
              sessionId: replacement.sessionId,
            }).records()
          ).filter((r) => r.value.type === 'assistant.message'),
        ).toHaveLength(1);
      },
      { pluginContributions: fixture.runtime.registry },
    );
  } finally {
    await fixture.dispose();
  }
});
