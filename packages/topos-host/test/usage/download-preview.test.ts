import { expect, it } from 'vitest';
import { withLocalHost } from '@/../test/local-host-fixture.js';
import { queryUsage } from '@/usage/query.js';
import { usageQueryOf } from '@/usage/filter.js';
import { dispatchControl } from '@/control.js';
it('下载入口只交付同连接的冻结快照，不接受路径或其他连接的标识', async () => {
  await withLocalHost(async (host) => {
    const owner = new AbortController();
    const page = await queryUsage(host, usageQueryOf({}), owner.signal);
    const call = (params: Record<string, unknown>, signal = owner.signal) =>
      dispatchControl(
        host,
        { jsonrpc: '2.0', id: 1, method: 'usage.export-preview', params },
        signal,
      );
    expect(await call({ snapshotId: page.snapshotId })).toMatchObject({
      result: { fileName: 'usage.csv', sha256: expect.stringMatching(/^[a-f0-9]{64}$/) },
    });
    expect(
      await call({ snapshotId: page.snapshotId }, new AbortController().signal),
    ).toHaveProperty('error');
    expect(await call({ snapshotId: page.snapshotId, path: '/private/export' })).toHaveProperty(
      'error',
    );
  });
});
