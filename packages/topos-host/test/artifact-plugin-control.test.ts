import { describe, expect, it } from 'vitest';
import { dispatchControl } from '@/control.js';
import { withHost, publishDelivered } from '@/../test/support.js';

describe('制品插件控制入口', () => {
  it('跨空间检索后按资源出处取回，而不依赖当前选中空间', async () => {
    await withHost(async (host) => {
      await host.createWorkspace('first', 'first');
      await publishDelivered(host, 'first', 'report.txt');
      await host.createWorkspace('second', 'second');
      const query = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: '@topos/plugin-artifact.search-all',
        params: {},
      });
      expect(query).toHaveProperty('result');
      const rows = (query as { result: { id: string; workspaceId: string }[] }).result;
      expect(rows.map((one) => one.workspaceId)).toEqual(['first']);
      const retrieved = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 2,
        method: '@topos/plugin-artifact.retrieve',
        params: { id: rows[0]!.id, workspaceId: 'first' },
      });
      expect(retrieved).toHaveProperty('result.bytes');
    });
  });
});
