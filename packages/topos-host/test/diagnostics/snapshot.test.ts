import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, it } from 'vitest';
import { withLocalHost } from '@/../test/local-host-fixture.js';
import {
  prepareDiagnostics,
  exportDiagnostics,
  discardDiagnostics,
} from '@/diagnostics/snapshot.js';
import { safeEntryOf } from '@/diagnostics/safe-entry.js';
import { installLocalExportDestinationAccess } from '@/export-destination.js';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';
import { openSessionLog } from '@topos/core';

it('安全投影排除正文、路径及任意字段，只保留闭集数值', () => {
  const row = safeEntryOf(
    {
      at: 1,
      level: 'info',
      code: 'summary',
      fields: {
        count: 2,
        inputTokens: -1,
        durationMs: NaN,
        path: '/private/secret',
        authorization: 'secret',
      },
      text: '私有正文',
    },
    'source-1',
  );
  expect(row?.fields).toEqual({ count: 2 });
  expect(JSON.stringify(row)).not.toContain('secret');
  expect(
    safeEntryOf({ at: 1, level: 'info', code: '/private/secret', fields: {} }, 'source-1'),
  ).toBeNull();
});

it('仅执行已选择安全贡献，报告不含身份正文，贡献卸载后必须重新预览', async () => {
  const registry = createPluginContributionRegistry();
  const plugin = { id: 'sample-a', version: '1', generation: 1 };
  let calls = 0;
  registry.register(plugin, 'diagnostic', 'safe', {
    offline: true,
    collect: async () => {
      calls += 1;
      return [
        {
          at: Date.now(),
          level: 'info',
          code: 'summary',
          fields: { count: 1, token: 'secret' },
          text: '私有正文',
        },
      ];
    },
  });
  await withLocalHost(
    async (host) => {
      const empty = await prepareDiagnostics(host, {
        includeRecentErrors: false,
        contributionKeys: [],
      });
      expect(empty.payload.entries).toEqual([]);
      expect(calls).toBe(0);
      const preview = await prepareDiagnostics(host, {
        includeRecentErrors: false,
        contributionKeys: ['sample-a:safe'],
      });
      expect(preview.payload.entries[0]?.fields).toEqual({ count: 1 });
      expect(JSON.stringify(preview.payload)).not.toContain('sample-a');
      expect(JSON.stringify(preview.payload)).not.toContain('secret');
      await registry.drain(plugin);
      await expect(
        exportDiagnostics(host, preview.snapshotId, preview.sha256, 'save'),
      ).rejects.toMatchObject({ code: 'PLUGIN_CONTRIBUTION_GENERATION_DRIFT' });
    },
    { pluginContributions: registry },
  );
});

it('关闭预览可中止仍在选择目标的导出，不发布文件', async () => {
  await withLocalHost(async (host) => {
    let selected!: (path: string) => void;
    installLocalExportDestinationAccess(host, {
      resolve: () =>
        new Promise((resolve) => {
          selected = resolve;
        }),
    });
    const preview = await prepareDiagnostics(host, {
      includeRecentErrors: false,
      contributionKeys: [],
    });
    const exporting = exportDiagnostics(host, preview.snapshotId, preview.sha256, 'save');
    discardDiagnostics(host, preview.snapshotId);
    selected(path.join(host.process.home, 'cancelled.json'));
    await expect(exporting).rejects.toMatchObject({ name: 'AbortError' });
  });
});

it('任务源超过读取配额时报告缺项，不先加载完整正文再裁剪', async () => {
  await withLocalHost(async (host) => {
    await host.createWorkspace('w1', '工作区');
    await host.createSession('s1', 'w1');
    const workspace = await host.workspaceOf('w1');
    await openSessionLog({ store: workspace.events, sessionId: 's1' }).append([
      { type: 'user.message', text: 'x'.repeat(4 * 1024 * 1024) },
      { type: 'run.model', runId: 'r1', model: 'm' },
    ]);
    const preview = await prepareDiagnostics(host, {
      includeRecentErrors: false,
      contributionKeys: [],
      run: { workspaceId: 'w1', sessionId: 's1', runId: 'r1' },
    });
    expect(preview.payload.entries).toEqual([]);
    expect(preview.payload.issues).toContainEqual({ sourceKey: 'run-1', code: 'truncated' });
  });
});

it('诊断导出与预览逐字节一致、重复确认幂等、摘要和连接隔离', async () => {
  await withLocalHost(async (host) => {
    const owner = new AbortController();
    installLocalExportDestinationAccess(host, {
      resolve: async () => path.join(host.process.home, 'report.json'),
    });
    const preview = await prepareDiagnostics(
      host,
      { includeRecentErrors: false, contributionKeys: [] },
      owner.signal,
    );
    await expect(
      exportDiagnostics(host, preview.snapshotId, 'wrong', 'save', owner.signal),
    ).rejects.toMatchObject({ code: 'DIAGNOSTIC_HASH_MISMATCH' });
    await expect(
      exportDiagnostics(
        host,
        preview.snapshotId,
        preview.sha256,
        'save',
        new AbortController().signal,
      ),
    ).rejects.toBeDefined();
    const receipt = await exportDiagnostics(
      host,
      preview.snapshotId,
      preview.sha256,
      'save',
      owner.signal,
    );
    expect(receipt.sha256).toBe(preview.sha256);
    expect(await readFile(receipt.path, 'utf8')).toBe(
      `${JSON.stringify(preview.payload, null, 2)}\n`,
    );
    expect(
      await exportDiagnostics(host, preview.snapshotId, preview.sha256, 'save', owner.signal),
    ).toEqual(receipt);
    discardDiagnostics(host, preview.snapshotId, owner.signal);
    await expect(
      exportDiagnostics(host, preview.snapshotId, preview.sha256, 'save', owner.signal),
    ).rejects.toBeDefined();
  });
});
