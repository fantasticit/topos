import { describe, expect, it } from 'vitest';
import { EMPTY_MODEL_DOC, mutateSystemConfig, readSystemConfig } from '@topos/core';
import { modelDocs } from '@/../test/model-test-support.js';
import { ModelExchange, exportModelConfig } from '@/model-exchange.js';

const payload = {
  format: 'topos-model-config',
  version: { major: 1, minor: 0 },
  channels: [
    {
      exportId: 'c',
      displayName: '来源甲',
      protocol: 'openai-compatible',
      baseUrl: 'http://127.0.0.1:9/v1',
      auth: 'bearer',
    },
  ],
  profiles: [
    {
      exportId: 'p',
      channelRef: 'c',
      displayName: '模型甲',
      remoteModelId: 'remote-a',
      purpose: 'chat',
      inputModalities: ['text'],
      outputModalities: ['text'],
      defaults: { purpose: 'chat', temperature: 0.3 },
    },
  ],
  credentials: { c: 'private-token' },
};

describe('模型配置交换事务', () => {
  it('无凭据分享可保存待配置来源；仅真实可用的对话候选要求默认模型', async () => {
    const docs = modelDocs();
    const exchange = new ModelExchange(docs, 'u');
    const missing = await exchange.preview(JSON.stringify({ ...payload, credentials: {} }), 'file');
    expect(missing).toMatchObject({
      defaultRequired: false,
      items: [{ profiles: [{ canBeDefault: false }] }],
    });
    await exchange.confirm(missing.draftId, {});
    const doc = (await readSystemConfig(docs)).models;
    expect(doc.currentId).toBeNull();
    expect(doc.channelSecrets).toEqual({});
    const other = new ModelExchange(modelDocs(), 'u');
    const ready = await other.preview(
      JSON.stringify({
        ...payload,
        credentials: {},
        channels: payload.channels.map((one) => ({ ...one, auth: 'none' })),
      }),
      'file',
    );
    expect(ready).toMatchObject({
      defaultRequired: true,
      items: [{ profiles: [{ canBeDefault: true }] }],
    });
    await expect(other.confirm(ready.draftId, {})).rejects.toMatchObject({
      code: 'MODEL_DEFAULT_REQUIRED',
    });
    await other.confirm(ready.draftId, { defaultProfileRef: 'p' });
  });
  it('完全重复跳过，同名异凭据需要独立改名，明确子集不会导入未选模型', async () => {
    const docs = modelDocs();
    const exchange = new ModelExchange(docs, 'u');
    const first = await exchange.preview(JSON.stringify(payload), 'file');
    const imported = await exchange.confirm(first.draftId, {
      includeCredentials: true,
      defaultProfileRef: 'p',
    });
    const duplicate = await exchange.preview(JSON.stringify(payload), 'file');
    expect(duplicate.items[0]).toMatchObject({ action: 'skip' });
    expect(await exchange.confirm(duplicate.draftId, { includeCredentials: true })).toEqual(
      imported,
    );
    const changed = await exchange.preview(
      JSON.stringify({ ...payload, credentials: { c: 'different-token' } }),
      'file',
    );
    expect(changed.items[0]).toMatchObject({ action: 'needs-input' });
    await expect(
      exchange.confirm(changed.draftId, { includeCredentials: true }),
    ).rejects.toMatchObject({ code: 'MODEL_IMPORT_NAME_CONFLICT' });
    await exchange.confirm(changed.draftId, {
      includeCredentials: true,
      channelNames: { c: '来源乙' },
      selectedProfileRefs: [],
    });
    const doc = (await readSystemConfig(docs)).models;
    expect(doc.channels).toHaveLength(2);
    expect(doc.profiles).toHaveLength(1);
    expect(doc.currentId).toBe(imported.currentId);
    expect(Object.values(doc.channelSecrets).sort()).toEqual(['different-token', 'private-token']);
  });
  it('预览不写入且不回密钥，确认一次落盘、重映射引用并可幂等重试，导出排除凭据', async () => {
    const docs = modelDocs();
    const exchange = new ModelExchange(docs, 'u');
    const preview = await exchange.preview(JSON.stringify(payload), 'file');
    expect(docs.entries.size).toBe(0);
    expect(JSON.stringify(preview)).not.toContain('private-token');
    await expect(exchange.confirm(preview.draftId, {})).rejects.toMatchObject({
      code: 'MODEL_SECRET_CONFIRMATION_REQUIRED',
    });
    const options = { includeCredentials: true, defaultProfileRef: 'p' };
    const result = await exchange.confirm(preview.draftId, options);
    expect(await exchange.confirm(preview.draftId, options)).toEqual(result);
    const doc = (await readSystemConfig(docs)).models;
    expect(doc.channels).toHaveLength(1);
    expect(doc.profiles[0]?.channelId).toBe(doc.channels[0]?.id);
    expect(doc.channelSecrets[doc.channels[0]!.id]).toBe('private-token');
    expect(doc.currentId).toBe(doc.profiles[0]?.id);
    const exported = exportModelConfig(doc);
    expect(JSON.stringify(exported)).not.toContain('private-token');
    expect(exported.profiles).toMatchObject([
      { remoteModelId: 'remote-a', defaults: { temperature: 0.3 } },
    ]);
  });

  it('取消、过期、换用户及畸形版本/链接不写入', async () => {
    const docs = modelDocs();
    let now = 0;
    const exchange = new ModelExchange(docs, 'u', () => now);
    const first = await exchange.preview(JSON.stringify(payload), 'file');
    expect(exchange.cancel(first.draftId)).toBe(true);
    await expect(exchange.confirm(first.draftId, {})).rejects.toMatchObject({
      code: 'MODEL_IMPORT_EXPIRED',
    });
    const second = await exchange.preview(JSON.stringify(payload), 'file');
    now = 600001;
    await expect(exchange.confirm(second.draftId, {})).rejects.toMatchObject({
      code: 'MODEL_IMPORT_EXPIRED',
    });
    await expect(
      new ModelExchange(docs, 'other').confirm(second.draftId, {}),
    ).rejects.toMatchObject({ code: 'MODEL_IMPORT_EXPIRED' });
    await expect(
      exchange.preview(JSON.stringify({ ...payload, version: { major: 2, minor: 0 } }), 'file'),
    ).rejects.toMatchObject({ code: 'MODEL_IMPORT_VERSION' });
    await expect(exchange.preview('https://127.0.0.1/import', 'link')).rejects.toMatchObject({
      code: 'INVALID_PARAMS',
    });
    expect(docs.entries.size).toBe(0);
  });

  it('目标在预览后变化拒绝确认，失败写入不留下半渠道；不覆盖工作区登记', async () => {
    const docs = modelDocs();
    const exchange = new ModelExchange(docs, 'u');
    const draft = await exchange.preview(JSON.stringify(payload), 'file');
    await mutateSystemConfig(docs, (config) => ({
      config: {
        ...config,
        models: { ...EMPTY_MODEL_DOC, catalogAutoUpdate: false },
        workspaces: [{ id: 'w', name: '工作区甲' }],
      },
      result: undefined,
    }));
    await expect(
      exchange.confirm(draft.draftId, { includeCredentials: true, defaultProfileRef: 'p' }),
    ).rejects.toMatchObject({ code: 'MODEL_IMPORT_CONFLICT' });
    const fresh = await exchange.preview(JSON.stringify(payload), 'file');
    const write = docs.write;
    docs.write = async () => {
      throw new Error('disk');
    };
    await expect(
      exchange.confirm(fresh.draftId, { includeCredentials: true, defaultProfileRef: 'p' }),
    ).rejects.toThrow('disk');
    docs.write = write;
    expect((await readSystemConfig(docs)).models.channels).toEqual([]);
    await exchange.confirm(fresh.draftId, { includeCredentials: true, defaultProfileRef: 'p' });
    expect((await readSystemConfig(docs)).workspaces).toEqual([{ id: 'w', name: '工作区甲' }]);
  });
});
