import { readFile } from 'node:fs/promises';
import { openSessionLog } from '@topos/core';
import { expect, it } from 'vitest';
import { openWorkspace } from '@/../test/support.js';
import { withLocalHost } from '@/../test/local-host-fixture.js';
import { queryUsage, exportUsage, installUsageMetadataAccess } from '@/usage/query.js';
import { usageQueryOf, dayOf } from '@/usage/filter.js';
import { installLocalExportDestinationAccess } from '@/export-destination.js';
import path from 'node:path';

it('分页冻结、全部导出、筛选绑定与连接隔离', async () => {
  await withLocalHost(async (host) => {
    await openWorkspace(host);
    const session = await host.createSession('s1', 'w1');
    const workspace = await host.workspaceOf(session.workspaceId);
    const log = openSessionLog({ store: workspace.events, sessionId: session.sessionId });
    for (const id of ['r1', 'r2']) {
      await log.append([
        { type: 'run.model', runId: id, model: 'm' },
        {
          type: 'run.settled',
          runId: id,
          status: 'ok',
          steps: 1,
          at: 100,
          usage: {
            inputTokens: 10,
            outputTokens: 1,
            cacheReadTokens: 5,
            cacheWriteTokens: 5,
            turns: 1,
            wallMs: 1,
          },
        },
      ]);
    }
    installUsageMetadataAccess(host, { title: async () => '=1+1,标题' });
    const owner = new AbortController();
    installLocalExportDestinationAccess(host, {
      resolve: async () => path.join(host.process.home, 'usage.csv'),
    });
    const query = usageQueryOf({ range: 'all', pageSize: 1, timeZone: 'UTC' });
    const first = await queryUsage(host, query, owner.signal);
    expect(first.rows).toHaveLength(1);
    expect(first.totals.runs).toBe(2);
    expect(first.cacheHitRate).toBe(0.25);
    const second = await queryUsage(host, { ...query, cursor: first.nextCursor! }, owner.signal);
    expect(second.rows[0]?.runId).not.toBe(first.rows[0]?.runId);
    await expect(
      queryUsage(host, { ...query, sourceKey: 'other', cursor: first.nextCursor! }, owner.signal),
    ).rejects.toMatchObject({ code: 'USAGE_INVALID_CURSOR' });
    await expect(
      exportUsage(host, first.snapshotId, 'save', new AbortController().signal),
    ).rejects.toBeDefined();
    const receipt = await exportUsage(host, first.snapshotId, 'save', owner.signal);
    expect(await exportUsage(host, first.snapshotId, 'save', owner.signal)).toEqual(receipt);
    const csv = await readFile(receipt.path, 'utf8');
    expect(csv.split('\r\n')).toHaveLength(4);
    expect(csv).toContain("'=1+1,标题");
    owner.abort();
    await expect(exportUsage(host, first.snapshotId, 'save', owner.signal)).rejects.toBeDefined();
  });
});

it('每个时间点按IANA时区归日，非法日期不被自动进位', () => {
  expect(dayOf(Date.parse('2026-03-08T07:59:00Z'), 'America/Los_Angeles')).toBe('2026-03-07');
  expect(dayOf(Date.parse('2026-03-08T10:01:00Z'), 'America/Los_Angeles')).toBe('2026-03-08');
  expect(() => usageQueryOf({ range: { day: '2026-02-30' } })).toThrow();
});
