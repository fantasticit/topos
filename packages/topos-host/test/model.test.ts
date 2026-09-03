import { describe, expect, it } from 'vitest';

import { hasSecret } from '@/model-doc.js';

import { openWorkspace, SAMPLE_PROFILE, withHost } from './support.js';

describe('模型档案', () => {
  it('model.list 不含密钥原文，能区分已配 / 未配', async () => {
    await withHost(async (host) => {
      await host.upsertModel(SAMPLE_PROFILE, 'sk-secret');
      await host.upsertModel({ ...SAMPLE_PROFILE, id: 'p2', displayName: 'empty' }, undefined);
      const listed = await host.listModels();
      expect(hasSecret(listed.profiles)).toBe(false);
      expect(listed.profiles.map((profile) => [profile.id, profile.apiKeySet])).toEqual([
        ['p1', true],
        ['p2', false],
      ]);
    });
  });

  it('无当前档案或无密钥时开始 run 失败，且未发起模型调用', async () => {
    let driverCalls = 0;
    await withHost(
      async (host) => {
        await openWorkspace(host);
        await host.createSession('s1', 'w1');
        await expect(host.submit('s1', 'hi', 'read-only')).rejects.toMatchObject({
          code: 'MODEL_NOT_CONFIGURED',
        });
        expect(driverCalls).toBe(0);
      },
      {
        driver: async () => {
          driverCalls += 1;
        },
      },
    );
  });

  /**
   * **没配密钥不再是"没配模型"。**
   *
   * 本地端点不校验凭据，而这条路此前一律拦在 `MODEL_NOT_CONFIGURED`——配好地址与
   * 模型名的用户被那句话打发去填一个端点根本不看的东西。
   */
  it('选中的档案没配密钥照样开得了 run，密钥给空串', async () => {
    const used: string[] = [];
    await withHost(
      async (host) => {
        await host.upsertModel(SAMPLE_PROFILE, undefined);
        await host.selectModel('p1');
        await openWorkspace(host);
        await host.createSession('s1', 'w1');
        await host.submit('s1', 'go', 'read-only');
        const parts = await host.requireModel();
        expect([used, parts.apiKey]).toEqual([['s1'], '']);
      },
      {
        driver: async (_host, submit) => {
          used.push(submit.sessionId);
        },
      },
    );
  });

  it('upsert/select 后下一场 run 用新档案', async () => {
    const used: string[] = [];
    await withHost(
      async (host) => {
        await host.upsertModel(SAMPLE_PROFILE, 'k1');
        await host.selectModel('p1');
        await host.upsertModel({ ...SAMPLE_PROFILE, id: 'p2', model: 'next' }, 'k2');
        await host.selectModel('p2');
        await openWorkspace(host);
        await host.createSession('s1', 'w1');
        await host.submit('s1', 'go', 'read-only');
        const parts = await host.requireModel();
        expect([used, parts.profile.model, parts.apiKey]).toEqual([['s1'], 'next', 'k2']);
      },
      {
        driver: async (host, submit) => {
          used.push(submit.sessionId);
          const parts = await host.requireModel();
          expect(parts.profile.id).toBe('p2');
        },
      },
    );
  });

  it('控制面留 maxConcurrentRuns 整型，缺省 4', async () => {
    await withHost(async (host) => {
      expect(host.runBudget.limit).toBe(4);
    });
    const homeHost = await withHost(async (host) => host.runBudget.limit, { maxConcurrentRuns: 2 });
    expect(homeHost).toBe(2);
  });
});
