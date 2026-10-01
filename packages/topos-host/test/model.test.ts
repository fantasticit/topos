import { describe, expect, it } from 'vitest';

import { SYSTEM_CONFIG_KEY } from '@topos/core';

import { hasSecret } from '@/model-doc.js';

import { openWorkspace, SAMPLE_PROFILE, withHost } from './support.js';

describe('模型档案', () => {
  it('model.list 不含密钥原文，能区分已配 / 未配', async () => {
    await withHost(async (host) => {
      await host.upsertModel(SAMPLE_PROFILE, 'sk-secret');
      await host.upsertModel({ ...SAMPLE_PROFILE, id: 'p2', displayName: 'empty' }, undefined);
      const listed = await host.listModels();
      expect(hasSecret([...listed.channels, ...listed.profiles])).toBe(false);
      expect(listed.channels.map((channel) => [channel.id, channel.apiKeySet])).toEqual([
        ['legacy-p1', true],
        ['legacy-p2', false],
      ]);
    });
  });

  it('旧写入入口省略密钥时保留既有渠道认证方式与密钥', async () => {
    await withHost(async (host) => {
      await host.upsertModel(SAMPLE_PROFILE, 'existing-secret');
      await host.upsertModel({ ...SAMPLE_PROFILE, displayName: '修改后的名称' }, undefined);

      const listed = await host.listModels();
      const resolved = await host.requireModel('p1');

      expect(listed.channels[0]).toMatchObject({ auth: 'bearer', apiKeySet: true });
      expect(resolved.apiKey).toBe('existing-secret');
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
        await host.upsertModel(
          { ...SAMPLE_PROFILE, id: 'p2', displayName: 'next', model: 'next' },
          'k2',
        );
        await host.selectModel('p2');
        await openWorkspace(host);
        await host.createSession('s1', 'w1');
        await host.submit('s1', 'go', 'read-only');
        const parts = await host.requireModel();
        expect([used, parts.profile.remoteModelId, parts.apiKey]).toEqual([['s1'], 'next', 'k2']);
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

  it('迁移后的待分类默认模型仍接受旧桌面端随提交显式带回的同一 id', async () => {
    let driverCalls = 0;
    await withHost(
      async (host) => {
        await host.process.docs.write(
          SYSTEM_CONFIG_KEY,
          JSON.stringify({
            version: 1,
            workspaces: [],
            models: {
              currentId: 'legacy',
              bindings: { 'topos.memory:embedding': 'legacy' },
              migrationClaims: {
                legacy: {
                  'topos.memory:embedding': {
                    purpose: 'embedding',
                    inputModalities: ['text'],
                    outputModalities: ['text'],
                  },
                },
              },
              profiles: [
                {
                  id: 'legacy',
                  displayName: '旧默认模型',
                  baseUrl: 'http://127.0.0.1:11434/v1',
                  model: 'legacy-model',
                  fillUsage: [],
                },
              ],
              secrets: { legacy: 'key' },
            },
          }),
        );
        await openWorkspace(host);
        await host.createSession('legacy-session', 'w1');

        await host.submit('legacy-session', '继续运行', 'read-only', 'legacy');

        expect(driverCalls).toBe(1);
        await expect(host.selectModel('legacy')).rejects.toMatchObject({
          code: 'MODEL_INCOMPATIBLE',
        });
      },
      {
        driver: async (host, submit) => {
          driverCalls += 1;
          const resolved = await host.requireModel(submit.modelProfileId);
          expect(resolved.profile).toMatchObject({ id: 'legacy', purpose: 'unclassified' });
        },
      },
    );
  });

  it('迁移后的非默认待分类模型仍接受既有定时任务按 id 调用', async () => {
    await withHost(async (host) => {
      await host.process.docs.write(
        SYSTEM_CONFIG_KEY,
        JSON.stringify({
          version: 1,
          workspaces: [],
          models: {
            currentId: 'default',
            profiles: [
              {
                id: 'default',
                displayName: '默认模型',
                baseUrl: 'http://127.0.0.1:11434/v1',
                model: 'default-model',
                fillUsage: [],
              },
              {
                id: 'scheduled',
                displayName: '定时任务模型',
                baseUrl: 'http://127.0.0.1:11434/v1',
                model: 'scheduled-model',
                fillUsage: [],
              },
            ],
            secrets: { default: 'key', scheduled: 'key' },
          },
        }),
      );

      await expect(host.requireModel('scheduled')).resolves.toMatchObject({
        profile: { id: 'scheduled', purpose: 'unclassified' },
      });
    });
  });

  it('控制面留 maxConcurrentRuns 整型，缺省 4', async () => {
    await withHost(async (host) => {
      expect(host.runBudget.limit).toBe(4);
    });
    const homeHost = await withHost(async (host) => host.runBudget.limit, { maxConcurrentRuns: 2 });
    expect(homeHost).toBe(2);
  });
});
