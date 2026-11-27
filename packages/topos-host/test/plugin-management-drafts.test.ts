import { describe, expect, it } from 'vitest';
import { dispatchControl } from '@/control.js';
import { mutatePluginDrafts, readPluginDrafts } from '@/plugin-management-drafts.js';
import { withManagementHost as withHost } from '@test/plugin-management-support.js';

describe('插件管理草稿公开入口', () => {
  it('按用户隔离，竞争写入只允许当前版本获胜，损坏文档保留', async () => {
    await withHost(async (host) => {
      const docs = host.process.docs;
      const results = await Promise.allSettled([
        mutatePluginDrafts(docs, 'u1', 'sources', {
          locator: 'https://localhost/one',
          expectedRevision: 0,
        }),
        mutatePluginDrafts(docs, 'u1', 'sources', {
          locator: 'https://localhost/two',
          expectedRevision: 0,
        }),
      ]);
      expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
      expect((await readPluginDrafts(docs, 'u1', 'sources')).items).toHaveLength(1);
      expect((await readPluginDrafts(docs, 'u2', 'sources')).items).toEqual([]);
      const key = (await docs.list()).find((name) =>
        name.endsWith('plugin-management/sources.json'),
      )!;
      await docs.write(key, '{"schemaVersion":999}');
      await expect(
        mutatePluginDrafts(docs, 'u1', 'sources', {
          locator: 'https://localhost/new',
          expectedRevision: 0,
        }),
      ).rejects.toThrow();
      expect(await docs.read(key)).toBe('{"schemaVersion":999}');
    });
  });

  it('写失败不丢原草稿，删除必须指定当前版本的已存身份', async () => {
    await withHost(async (host) => {
      const docs = host.process.docs;
      const first = await mutatePluginDrafts(docs, 'u1', 'sources', {
        locator: 'https://localhost/catalog',
        expectedRevision: 0,
      });
      const failing = {
        ...docs,
        write: async () => {
          throw new Error('模拟磁盘失败');
        },
      };
      await expect(
        mutatePluginDrafts(failing, 'u1', 'sources', {
          locator: 'https://localhost/new',
          expectedRevision: 1,
        }),
      ).rejects.toThrow();
      expect(await readPluginDrafts(docs, 'u1', 'sources')).toEqual(first);
      await expect(
        mutatePluginDrafts(docs, 'u1', 'sources', { expectedRevision: 1 }, true),
      ).rejects.toThrow();
      const removed = await mutatePluginDrafts(
        docs,
        'u1',
        'sources',
        { id: first.items[0]!.id, expectedRevision: 1 },
        true,
      );
      expect(removed.items).toEqual([]);
    });
  });
  it('本机保存来源并去重，版本冲突不覆盖，删除不产生安装', async () => {
    await withHost(async (host) => {
      const call = (method: string, params = {}) =>
        dispatchControl(host, { jsonrpc: '2.0', id: 1, method, params });
      const first = await call('plugin.sources.save', {
        locator: 'https://localhost/catalog',
        expectedRevision: 0,
      });
      expect(first).toHaveProperty('result.revision', 1);
      expect(first).toHaveProperty('result.items.0.connection', 'not-connected');
      const duplicate = await call('plugin.sources.save', {
        locator: 'https://LOCALHOST/catalog',
        expectedRevision: 1,
      });
      expect(duplicate).toHaveProperty('result.items.length', 1);
      expect(
        await call('plugin.sources.save', {
          locator: 'https://localhost/other',
          expectedRevision: 0,
        }),
      ).toHaveProperty('error.data.code', 'PLUGIN_DRAFT_CONFLICT');
      expect(await call('plugin.sources.list')).toHaveProperty('result.items.length', 1);
      expect(await call('plugin.installations.list')).toHaveProperty('result.length', 0);
    });
  });

  it('拒绝携带认证的来源，发布草稿没有伪造检查或发布结果', async () => {
    await withHost(async (host) => {
      const call = (method: string, params = {}) =>
        dispatchControl(host, { jsonrpc: '2.0', id: 1, method, params });
      for (const locator of [
        'https://user:secret@localhost/path',
        'http://localhost/path',
        'https://localhost/path?token=secret',
      ]) {
        expect(await call('plugin.sources.preview', { locator })).toHaveProperty(
          'error.data.code',
          'PLUGIN_SOURCE_INVALID',
        );
      }
      const draft = await call('plugin.publish-drafts.save', {
        name: '本地草稿',
        version: '1.2.3',
        summary: '尚未关联插件目录',
        expectedRevision: 0,
      });
      expect(draft).toHaveProperty('result.items.0.validation', 'not-checked');
      expect(draft).toHaveProperty('result.items.0.publication', 'not-connected');
      expect(
        await call('plugin.publish-drafts.save', {
          name: '伪造检查',
          version: '1.2.3',
          summary: '内容',
          validation: 'valid',
          expectedRevision: 1,
        }),
      ).toHaveProperty('error');
    });
  });
});
