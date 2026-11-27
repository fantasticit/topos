import { expect, it } from 'vitest';
import { dispatchControl } from '@/control.js';
import { mutateModelDoc } from '@/model-doc.js';
import { withManagementHost } from '@test/plugin-management-support.js';

it('收藏绑定精确来源和模型快照，过期修订与参数不被接受', async () => {
  await withManagementHost(async (host) => {
    await mutateModelDoc(host.process.docs, (doc) => ({
      doc: {
        ...doc,
        channels: ['a', 'b'].map((id) => ({
          id,
          displayName: id,
          protocol: 'openai-compatible' as const,
          baseUrl: 'http://127.0.0.1:8080',
          auth: 'none' as const,
        })),
        profiles: ['a', 'b'].map((id) => ({
          id,
          channelId: id,
          displayName: id,
          remoteModelId: 'same',
          purpose: 'chat',
          inputModalities: ['text'] as const,
          outputModalities: ['text'] as const,
          defaults: { purpose: 'chat' },
          fillUsage: [],
        })),
      },
      result: undefined,
    }));
    const call = (method: string, params = {}) =>
      dispatchControl(host, { jsonrpc: '2.0', id: 1, method, params });
    expect(
      await call('model.favorites.save', {
        revision: 0,
        profileId: 'a',
        parameters: { temperature: 0.2 },
      }),
    ).toHaveProperty('result.revision', 1);
    expect(
      await call('model.favorites.save', { revision: 1, profileId: 'b', parameters: {} }),
    ).toHaveProperty('result.items.length', 2);
    expect(
      await call('model.favorites.save', { revision: 0, profileId: 'a', parameters: {} }),
    ).toHaveProperty('error.data.code', 'DRAFT_CONFLICT');
    expect(
      await call('model.favorites.save', {
        revision: 2,
        profileId: 'a',
        parameters: { credential: 'secret' },
      }),
    ).toHaveProperty('error.data.code', 'INVALID_PARAMS');
    expect(await call('model.favorites.list')).toHaveProperty('result.items.0.sourceKey', 'a');
    await mutateModelDoc(host.process.docs, (doc) => ({
      doc: { ...doc, profiles: doc.profiles.filter((p) => p.id !== 'a') },
      result: undefined,
    }));
    expect(await call('model.favorites.list')).toHaveProperty(
      'result.items.0.availability',
      'missing',
    );
  });
});
