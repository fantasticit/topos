import { readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { parseToposPluginManifest } from '@topos/plugin-contract';
import { openSessionLog, type ModelTransport } from '@topos/core';
import type { ToposPluginModule } from '@topos/plugin-node-api';
import skillPlugin from '@test-plugin/skill';
import teamPlugin from '@test-plugin/team';
import workPlugin from '@test-plugin/work';
import subagentPlugin from '@test-plugin/subagent';
import { diagnosticSources } from '@/diagnostics/sources.js';
import { prepareDiagnostics } from '@/diagnostics/snapshot.js';
import { dispatchControl } from '@/control.js';
import { applySummon, resolveSummon } from '@/summon.js';
import { openWorkspace, provisionModel } from '@host-test/support.js';
import { withLocalHost } from '@host-test/local-host-fixture.js';
import { installPluginCatalog } from '@/plugin-catalog-rpc.js';
import { startRuntimePlugins } from '@host-test/runtime-plugins.js';

function runtimeEntry(name: string, module: ToposPluginModule) {
  const file = new URL(`../../../topos-plugin-${name}/package.json`, import.meta.url);
  return {
    manifest: parseToposPluginManifest(readFileSync(file, 'utf8')),
    activate: module.activate,
  };
}

it('真实来源、定义、peer 注册与召唤共同消费固定来源；撤销后不再带入正文', async () => {
  const requests: string[] = [];
  const transport: ModelTransport = {
    id: 'reference-wire',
    async *stream(request) {
      requests.push(JSON.stringify(request));
      yield { type: 'message_start', messageId: 'reply' };
      yield { type: 'text_delta', text: 'done' };
      yield { type: 'stop', reason: 'end_turn' };
    },
  };
  const fixture = await startRuntimePlugins([
    runtimeEntry('work', workPlugin),
    runtimeEntry('subagent', subagentPlugin),
    runtimeEntry('team', teamPlugin),
    runtimeEntry('skill', skillPlugin),
  ]);
  try {
    await fixture.runtime.setEnabledPluginIds(
      new Set([
        '@topos/plugin-work',
        '@topos/plugin-subagent',
        '@topos/plugin-team',
        '@topos/plugin-skill',
      ]),
    );
    expect(
      fixture.runtime.snapshot().catalog.map((row) => ({
        id: row.manifest.id,
        state: row.state,
        code: row.code,
        reason: row.reason,
      })),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: '@topos/plugin-skill', state: 'active' }),
      ]),
    );
    await withLocalHost(
      async (host) => {
        const home = host.process.home;
        installPluginCatalog(host, fixture.runtime.catalog, fixture.runtime);
        host.startPluginBackgroundServices();
        await openWorkspace(host);
        const call = async <T>(
          pluginId: string,
          method: string,
          params: Record<string, unknown>,
        ) => {
          const reply = await dispatchControl(host, {
            jsonrpc: '2.0',
            id: method,
            method: 'plugin.call',
            params: { pluginId, method, params: { workspaceId: 'w1', ...params } },
          });
          expect(reply).not.toHaveProperty('error');
          return ('result' in reply ? reply.result : undefined) as T;
        };
        const source = path.join(home, 'catalog-input');
        await mkdir(path.join(source, 'guide'), { recursive: true });
        await writeFile(path.join(source, 'guide', 'SKILL.md'), '# fixed-reference-instructions\n');
        await writeFile(
          path.join(source, 'catalog.json'),
          JSON.stringify({
            version: 1,
            id: 'fixture-catalog',
            title: '来源目录',
            entries: [
              {
                id: 'guide',
                name: 'guide',
                displayName: '参考指引',
                directory: 'guide',
                categories: [],
              },
            ],
          }),
        );
        const preview = await call<{ previewId: string }>(
          '@topos/plugin-skill',
          'skill.import.preview',
          { source },
        );
        const imported = await call<{
          items: { resource: { sourceId: string; digest: string } }[];
        }>('@topos/plugin-skill', 'skill.catalog.import', { previewId: preview.previewId });
        const resource = imported.items[0]!.resource;
        await call('@topos/plugin-team', 'team.agents.save', {
          profile: {
            id: 'review',
            expert: 'review',
            displayName: '审阅',
            description: '核对',
            instructions: 'original-instructions',
            tools: ['Read'],
            runtime: { kind: 'topos' },
          },
        });
        const targets = await call<{ targets: { definitionId: string; revision: number }[] }>(
          '@topos/plugin-skill',
          'skill.reference.targets',
          {},
        );
        const target = targets.targets.find((one) => one.definitionId === 'review')!;
        expect(target).toBeDefined();
        await call('@topos/plugin-skill', 'skill.reference.add', {
          definitionId: 'review',
          expectedRevision: target.revision,
          resource,
        });
        const read = () =>
          call<{ revision: number; references: { referenceId: string; digest: string }[] }>(
            '@topos/plugin-skill',
            'skill.reference.read',
            { definitionId: 'review' },
          );
        const references = await read();
        expect(references.references).toHaveLength(1);
        expect(references.references[0]?.digest).toBe(resource.digest);
        const sources = diagnosticSources(host);
        const safe = sources.find(
          (source) => source.key === '@topos/plugin-team:team.definition-references',
        );
        expect(safe?.offline).toBe(true);
        const diagnostic = await prepareDiagnostics(host, {
          includeRecentErrors: false,
          contributionKeys: [safe!.key],
        });
        expect(diagnostic.payload.entries.map((entry) => entry.fields)).toEqual([{ count: 1 }]);
        expect(JSON.stringify(diagnostic.payload)).not.toContain('original-instructions');
        const workspace = await host.workspaceOf('w1');
        const ref = { provider: '@topos/plugin-team', id: 'review' };
        expect(requests).toEqual([]);
        const resolved = await resolveSummon(host, workspace, ref);
        expect(resolved.persona?.body).toContain('fixed-reference-instructions');
        // 定义端保存固定快照，来源缺席时仍可解析；引用本身不启动模型请求。
        await fixture.runtime.setEnabledPluginIds(
          new Set(['@topos/plugin-work', '@topos/plugin-subagent', '@topos/plugin-team']),
        );
        expect((await resolveSummon(host, workspace, ref)).persona?.body).toBe(
          resolved.persona?.body,
        );
        await fixture.runtime.setEnabledPluginIds(
          new Set([
            '@topos/plugin-work',
            '@topos/plugin-subagent',
            '@topos/plugin-team',
            '@topos/plugin-skill',
          ]),
        );
        await provisionModel(host);
        await host.createSession('reference-run', 'w1');
        await applySummon(host, workspace, 'reference-run', ref);
        await host.submit('reference-run', '开始核对', 'read-only');
        await vi.waitFor(() => expect(host.sessions.get('reference-run')?.phase).toBe('idle'));
        expect(requests.some((request) => request.includes('fixed-reference-instructions'))).toBe(
          true,
        );
        const records = await openSessionLog({
          store: workspace.events,
          sessionId: 'reference-run',
        }).records();
        expect(JSON.stringify(records)).toContain('fixed-reference-instructions');
        // 改变导入源不改变已经固定的快照。
        await writeFile(path.join(source, 'guide', 'SKILL.md'), '# changed-original-source\n');
        expect((await resolveSummon(host, workspace, ref)).persona?.body).toBe(
          resolved.persona?.body,
        );
        await call('@topos/plugin-skill', 'skill.reference.remove', {
          definitionId: 'review',
          expectedRevision: references.revision,
          referenceId: references.references[0]!.referenceId,
        });
        expect((await read()).references).toHaveLength(0);
        expect((await resolveSummon(host, workspace, ref)).persona?.body).toBe(
          'original-instructions',
        );
      },
      {
        transport,
        pluginContributions: fixture.runtime.registry,
      },
    );
  } finally {
    await fixture.dispose();
  }
});
