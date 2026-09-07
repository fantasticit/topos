/**
 * **模型档案读写的是 `<home>/config.json`，不是 `users/<uid>/models.json`。**
 *
 * 落点必须与命令行读的那一份**逐字节相同**——不同的话，"我在桌面端配好的模型"在
 * 命令行里依然不存在，而两边各自的用例都会是绿的（它们各读各的文件）。
 *
 * 判据因此落在**文件本身**上：断言 `config.json` 里有什么，而不是断言
 * `listModels()` 返回了什么。后者只能证明"写进去的读得出来"，两个宿主各写各的
 * 文件时它照样成立。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { SYSTEM_CONFIG_KEY, type SystemConfig } from '@topos/core';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { ToposHost } from '@/host.js';

const { auditCleanup } = vi.hoisted(() => ({ auditCleanup: [] as Promise<void>[] }));

vi.mock('@topos/core', async (importOriginal) => {
  const core = await importOriginal<typeof import('@topos/core')>();
  return {
    ...core,
    createSecurityAuditStore: (...args: Parameters<typeof core.createSecurityAuditStore>) => {
      const store = core.createSecurityAuditStore(...args);
      const cleanupExpired = store.cleanupExpired;
      store.cleanupExpired = () => {
        const pending = cleanupExpired();
        auditCleanup.push(pending);
        return pending;
      };
      return store;
    },
  };
});

const dirs: string[] = [];

afterEach(async () => {
  // 构造宿主会异步清理审计分片；等真实写入结束后才能删除夹具目录。
  await Promise.all(auditCleanup.splice(0));
  await Promise.all(dirs.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

async function tempHome(): Promise<string> {
  const made = await mkdtemp(path.join(os.tmpdir(), 'topos-cfgjson-'));
  dirs.push(made);
  return made;
}

const PROFILE = {
  id: 'p1',
  displayName: '甲',
  baseUrl: 'http://127.0.0.1:8080',
  model: '甲模型',
  fillUsage: [],
};

describe('模型档案的落点', () => {
  it('写进 config.json——那是命令行也读的那一份', async () => {
    const home = await tempHome();
    const host = new ToposHost({ home, homedir: home, env: {} });
    try {
      await host.upsertModel(PROFILE, 'sk-1');
      await host.selectModel('p1');

      const raw = await host.process.docs.read(SYSTEM_CONFIG_KEY);
      const config = JSON.parse(raw ?? 'null') as SystemConfig;

      expect(config.models.currentId).toBe('p1');
      expect(config.models.profiles[0]?.remoteModelId).toBe('甲模型');
      expect(config.models.channelSecrets['legacy-p1']).toBe('sk-1');
    } finally {
      host.dispose();
    }
  });

  it('旧宿主入口把纯空白密钥保持为无认证配置', async () => {
    const home = await tempHome();
    const host = new ToposHost({ home, homedir: home, env: {} });
    try {
      await host.upsertModel(PROFILE, '   ');
      await host.selectModel('p1');

      const raw = await host.process.docs.read(SYSTEM_CONFIG_KEY);
      const config = JSON.parse(raw ?? 'null') as SystemConfig;
      expect(config.models.channels[0]?.auth).toBe('none');
      expect((await host.listModels()).currentId).toBe('p1');
    } finally {
      host.dispose();
    }
  });

  it('**不再往 users/<uid>/models.json 写**——两份文件就是两套配置', async () => {
    const home = await tempHome();
    const host = new ToposHost({ home, homedir: home, env: {} });
    try {
      await host.upsertModel(PROFILE, 'sk-1');

      const legacy = await host.process.docs.read(
        `${host.process.layout.user('local').dir}/models.json`,
      );

      expect(legacy).toBeNull();
    } finally {
      host.dispose();
    }
  });

  it('config.json 里已有的档案，列得出来', async () => {
    const home = await tempHome();
    const seed = new ToposHost({ home, homedir: home, env: {} });
    try {
      await seed.process.docs.write(
        SYSTEM_CONFIG_KEY,
        JSON.stringify({
          version: 1,
          models: { currentId: 'p9', profiles: [{ ...PROFILE, id: 'p9' }], secrets: { p9: 'sk' } },
          workspaces: [],
        }),
      );
    } finally {
      seed.dispose();
    }

    const host = new ToposHost({ home, homedir: home, env: {} });
    try {
      const listed = await host.listModels();

      expect(listed.currentId).toBe('p9');
      // 列出去的那一份**不带密钥**：它会经 RPC 走到界面。
      expect(JSON.stringify(listed)).not.toContain('sk');
      expect(listed.channels[0]?.apiKeySet).toBe(true);
    } finally {
      host.dispose();
    }
  });

  it('改一个档案不该把工作空间登记抹掉——它们在同一份文件里', async () => {
    const home = await tempHome();
    const host = new ToposHost({ home, homedir: home, env: {} });
    try {
      await host.process.docs.write(
        SYSTEM_CONFIG_KEY,
        JSON.stringify({
          version: 1,
          models: { currentId: null, profiles: [], secrets: {} },
          workspaces: [{ id: 'w1', name: '我的项目', root: '/tmp/x' }],
        }),
      );

      await host.upsertModel(PROFILE, 'sk-1');

      const raw = await host.process.docs.read(SYSTEM_CONFIG_KEY);
      const config = JSON.parse(raw ?? 'null') as SystemConfig;
      expect(config.workspaces).toHaveLength(1);
    } finally {
      host.dispose();
    }
  });
});
