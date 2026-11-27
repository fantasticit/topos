import { expect, it, vi } from 'vitest';
import type { ModelTransport } from '@topos/core';
import { withLocalHost } from '@/../test/local-host-fixture.js';
import { provisionModel, openWorkspace } from '@/../test/support.js';
import { queryUsage } from '@/usage/query.js';
import { usageQueryOf } from '@/usage/filter.js';
import { renameTask } from '@/task-metadata.js';
import { readModelDoc, mutateModelDoc } from '@/model-doc.js';

it('真实宿主运行落盘后查询同一结算，来源改名不回填旧记录', async () => {
  const transport: ModelTransport = {
    id: 'local-usage-test',
    async *stream() {
      yield { type: 'message_start', messageId: 'm1' };
      yield { type: 'text_delta', text: '完成' };
      yield {
        type: 'usage',
        usage: { inputTokens: 10, outputTokens: 2, cacheReadTokens: 3, cacheWriteTokens: 0 },
      };
      yield { type: 'stop', reason: 'end_turn' };
    },
  };
  await withLocalHost(
    async (host) => {
      await openWorkspace(host);
      await provisionModel(host);
      await host.createSession('s1', 'w1');
      const source = (await readModelDoc(host.process.docs)).channels[0]!;
      await host.submit('s1', '开始', 'read-only');
      const query = usageQueryOf({ workspaceId: 'w1' });
      await vi.waitFor(async () => expect((await queryUsage(host, query)).totals.runs).toBe(1));
      await mutateModelDoc(host.process.docs, (doc) => ({
        doc: {
          ...doc,
          channels: doc.channels.map((channel) => ({ ...channel, displayName: '已改名' })),
        },
        result: undefined,
      }));
      await renameTask(host, { workspaceId: 'w1', sessionId: 's1' }, 'custom-task-name', 0);
      const result = await queryUsage(host, query);
      expect(result.rows[0]?.title).toBe('custom-task-name');
      expect(result.totals).toMatchObject({
        runs: 1,
        inputTokens: 10,
        outputTokens: 2,
        cacheReadTokens: 3,
      });
      expect(result.rows[0]?.source).toMatchObject({
        key: source.id,
        title: source.displayName,
        provenance: 'recorded',
      });
    },
    { transport },
  );
});
