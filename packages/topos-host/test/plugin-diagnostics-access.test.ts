import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { openSessionLog, type SessionEvent } from '@topos/core';
import { describe, expect, it } from 'vitest';

import { readSessionSummon } from '@/session-summon.js';

import { TEST_PLUGIN_CATALOG, derivedSessionFixtureEntry } from './capability-fixture.js';
import { openWorkspace, withHost } from './support.js';

const said = (text: string): readonly SessionEvent[] =>
  [
    { type: 'run.model', runId: 'r1', model: 'fixture', profileId: 'p1' },
    { type: 'user.message', text },
  ] as unknown as readonly SessionEvent[];

describe('插件诊断端口', () => {
  it('索引全部工作区，并按盘上事实收集父会话、派生会话与不可达说明', async () => {
    const catalog = [
      ...TEST_PLUGIN_CATALOG,
      derivedSessionFixtureEntry('fixture.plugin.fix', 'fix'),
    ];
    await withHost(
      async (host) => {
        await openWorkspace(host, 'w1');
        await host.createWorkspace('w2', 'w2');
        const first = await host.workspaceOf('w1');
        const second = await host.workspaceOf('w2');
        await openSessionLog({ store: first.events, sessionId: 'parent' }).append(said('主对话'));
        await openSessionLog({ store: first.events, sessionId: 'parent--fix-a1' }).append(
          said('派生对话'),
        );
        await openSessionLog({ store: second.events, sessionId: 'other' }).append(said('另一空间'));

        const brokenManifest = host.process.layout.workspace(host.userId, 'broken').manifest;
        await mkdir(path.dirname(brokenManifest), { recursive: true });
        await writeFile(brokenManifest, '{ 不是 JSON', 'utf8');

        const index = await host.platform.diagnostics.indexSessions();
        expect(index.homeOf.get('parent')).toBe('w1');
        expect(index.derivedIds.has('parent--fix-a1')).toBe(true);
        expect(index.unreadableWorkspaces).toEqual(['broken']);

        const collected = await host.platform.diagnostics.collectSessions(
          [
            { sessionId: 'parent', workspaceId: 'w2', metadata: { source: 'fixture' } },
            { sessionId: 'missing-run', workspaceId: 'w1', viaRunRecord: true },
            { sessionId: 'unreachable', workspaceId: 'broken' },
            { sessionId: 'unknown', workspaceId: '' },
          ],
          index,
        );
        expect(collected[0]).toMatchObject({
          sessionId: 'parent',
          workspaceId: 'w1',
          metadata: { source: 'fixture' },
        });
        expect(collected[0]?.records).not.toHaveLength(0);
        expect(collected[0]?.children.map((child) => child.sessionId)).toEqual(['parent--fix-a1']);
        expect(collected[1]?.note).toContain('运行记录');
        expect(collected[2]?.note).toContain('打不开');
        expect(collected[3]?.note).toContain('1 个工作区');

        const entries = await host.platform.diagnostics.listEntries();
        const w1 = entries.find((entry) => entry.workspaceId === 'w1');
        expect(w1?.entries.find((entry) => entry.sessionId === 'parent--fix-a1')?.derived).toBe(
          true,
        );
        await expect(host.platform.diagnostics.firstText('w1', 'parent')).resolves.toBe('主对话');
        await expect(host.platform.diagnostics.heartbeat(Date.now())).resolves.toBeDefined();
        await expect(host.platform.diagnostics.doctor()).resolves.toEqual(expect.any(Object));

        await host.createSession('selected', 'w1');
        const capabilityKey = TEST_PLUGIN_CATALOG[0]?.manifest.capability.key;
        if (capabilityKey === undefined) {
          throw new Error('测试插件目录不能为空。');
        }
        await expect(host.platform.isCapabilityEnabled(capabilityKey)).resolves.toBe(true);
        await expect(
          host.platform.selectSummon('w1', 'selected', {
            provider: 'expert-package',
            id: 'engineering-workflow-skills',
          }),
        ).resolves.toBeUndefined();
        await expect(readSessionSummon(first, 'selected')).resolves.toEqual({
          provider: 'expert-package',
          id: 'engineering-workflow-skills',
        });
      },
      { pluginCatalog: catalog },
    );
  });

  it('没有选中工作区时，诊断目标从盘上已有工作区选择', async () => {
    await withHost(async (host) => {
      await host.createWorkspace('disk-workspace', 'disk-workspace');
      expect(host.selectedWorkspaceId).toBeNull();

      await expect(host.platform.diagnostics.doctor()).resolves.toEqual(expect.any(Object));
    });
  });
});
