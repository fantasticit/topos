import { describe, expect, it } from 'vitest';
import { userDocKey } from '@topos/core';
import { dispatchControl } from '@/control.js';
import { readModelDoc } from '@/model-doc.js';
import { withModelHost as withHost } from '@/../test/model-test-support.js';

type Host = Parameters<typeof dispatchControl>[0];
async function rpc(host: Host, method: string, params: Record<string, unknown> = {}) {
  const response = await dispatchControl(host, { jsonrpc: '2.0', id: 1, method, params });
  if ('error' in response) {
    throw Object.assign(new Error(response.error.message), response.error.data);
  }
  return response.result as Record<string, unknown>;
}

async function provision(host: Host) {
  for (const id of ['a', 'b']) {
    await host.upsertModel(
      { id, displayName: id, baseUrl: 'http://127.0.0.1:9/v1', model: id, fillUsage: [] },
      `secret-${id}`,
    );
  }
  await host.selectModel('a');
}

describe('模型管理真实控制入口', () => {
  it('删除预览列出组影响，确认失效时不删除，确认后保留组的缺失成员与历史', async () => {
    await withHost(async (host) => {
      await provision(host);
      const group = await rpc(host, 'model.group.upsert', {
        expectedRevision: 0,
        group: { name: '组合甲', strategy: 'order', members: [{ profileId: 'a', enabled: true }] },
      });
      const preview = await rpc(host, 'model.removal.preview', { kind: 'profile', id: 'a' });
      expect(preview).toMatchObject({
        groups: [{ id: group.id }],
        impact: { clearedCurrent: true, profileIds: ['a'] },
      });
      await rpc(host, 'model.presentation.update', {
        expectedRevision: 1,
        hiddenProfileIds: ['a'],
      });
      await expect(
        rpc(host, 'model.removal.confirm', {
          kind: 'profile',
          id: 'a',
          confirmation: preview.confirmation,
        }),
      ).rejects.toMatchObject({ code: 'MODEL_REVISION_CONFLICT' });
      expect((await readModelDoc(host.process.docs)).profiles).toHaveLength(2);
      const latest = await rpc(host, 'model.removal.preview', { kind: 'profile', id: 'a' });
      await rpc(host, 'model.removal.confirm', {
        kind: 'profile',
        id: 'a',
        confirmation: latest.confirmation,
      });
      expect((await readModelDoc(host.process.docs)).profiles.map((one) => one.id)).toEqual(['b']);
      expect(await rpc(host, 'model.group.preview', { groupId: group.id })).toMatchObject({
        outcome: 'unavailable',
        trace: [{ profileId: 'a', reason: 'missing' }],
      });
    });
  });
  it('排序和隐藏持久化，不改变默认、凭据及组预览的可执行性', async () => {
    await withHost(async (host) => {
      await provision(host);
      const before = await readModelDoc(host.process.docs);
      await rpc(host, 'model.presentation.update', {
        expectedRevision: 0,
        sourceOrder: ['legacy-b', 'legacy-a'],
        hiddenProfileIds: ['a'],
      });
      const state = await rpc(host, 'model.presentation.get');
      expect(state).toMatchObject({
        revision: 1,
        sourceOrder: ['legacy-b', 'legacy-a'],
        hiddenProfileIds: ['a'],
      });
      expect(await readModelDoc(host.process.docs)).toEqual(before);
      expect(
        await host.process.docs.read(userDocKey(host.userId, 'model-settings.json')),
      ).not.toBeNull();
      await expect(
        rpc(host, 'model.presentation.update', { expectedRevision: 0, hiddenProfileIds: [] }),
      ).rejects.toMatchObject({ code: 'MODEL_REVISION_CONFLICT' });
      const group = await rpc(host, 'model.group.upsert', {
        expectedRevision: 1,
        group: { name: '组合甲', strategy: 'order', members: [{ profileId: 'a', enabled: true }] },
      });
      expect(await rpc(host, 'model.group.preview', { groupId: group.id })).toMatchObject({
        outcome: 'routed',
        profileId: 'a',
      });
    });
  });

  it('配置损坏不覆盖原字节，未连接托管项不能成为档案', async () => {
    await withHost(async (host) => {
      const key = userDocKey(host.userId, 'model-settings.json');
      await host.process.docs.write(key, '{broken');
      await expect(
        rpc(host, 'model.presentation.update', { expectedRevision: 0 }),
      ).rejects.toMatchObject({ code: 'MODEL_SETTINGS_DAMAGED' });
      expect(await host.process.docs.read(key)).toBe('{broken');
      expect(await rpc(host, 'model.managed.status')).toMatchObject({
        status: 'not-connected',
        models: [],
        quota: null,
        canAuthorize: false,
      });
      await expect(host.selectModel('managed')).rejects.toMatchObject({
        code: 'MODEL_INCOMPATIBLE',
      });
    });
  });

  it('来源投影不带秘密，以连接而不是品牌生成身份', async () => {
    await withHost(async (host) => {
      await provision(host);
      const state = await rpc(host, 'model.sources');
      expect(state.sources).toMatchObject([
        { channelId: 'legacy-a', sourceKey: 'legacy-a' },
        { channelId: 'legacy-b', sourceKey: 'legacy-b' },
      ]);
      expect(JSON.stringify(state)).not.toContain('secret-');
    });
  });
});
