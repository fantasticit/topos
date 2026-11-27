import { describe, expect, it } from 'vitest';
import { dispatchControl } from '@/control.js';
import { withModelHost } from '@/../test/model-test-support.js';
import { readModelDoc } from '@/model-doc.js';

describe('辅助用途缺席降级', () => {
  it('未配置来源时保留真实未绑定状态，拒绝不存在的档案', async () => {
    await withModelHost(async (host) => {
      const before = await readModelDoc(host.process.docs);
      const listed = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: 'model.auxiliary.list',
        params: {},
      });
      expect(listed).toMatchObject({
        result: {
          purposes: expect.arrayContaining([
            expect.objectContaining({
              key: 'title-generation',
              availability: 'unbound',
              canConfigure: true,
              enabled: false,
            }),
          ]),
        },
      });
      const saved = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 2,
        method: 'model.auxiliary.set',
        params: { key: 'title-generation', profileId: 'missing' },
      });
      expect(saved).toMatchObject({ error: { data: { code: 'MODEL_INCOMPATIBLE' } } });
      const invalid = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 3,
        method: 'model.auxiliary.set',
        params: { pluginId: 'absent', key: 'declared', profileId: 123 },
      });
      expect(invalid).toMatchObject({ error: { data: { code: 'INVALID_PARAMS' } } });
      expect(await readModelDoc(host.process.docs)).toEqual(before);
    });
  });
});
