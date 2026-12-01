/**
 * P1-f：恢复行按**引擎**取检查结论。模型优先会话没有用户配置的档案，检查结论以引擎的合成档案
 * 标识落盘（与用户档案标识的文法不相交），检查 control 认得它；任务成功同样刷新它。
 */
import { describe, expect, it } from 'vitest';

import type { DocKey, DocStore } from '@topos/core';
import type {
  DuplexProcess,
  PluginBackgroundServiceContext,
  PluginProcessLaunch,
} from '@topos/plugin-node-api';

import {
  EXTERNAL_AGENT_NAMESPACE,
  readExternalConfig,
  recordExternalCheck,
  recordExternalSuccess,
} from '@/config.js';
import { engineProfile, externalEngineOf } from '@/engine/engines.js';
import { createExternalProfileCheckContributions } from '@/node/profile-check-control.js';

function memoryDocs(): DocStore & { readonly values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    read: async (key) => values.get(key as string) ?? null,
    write: async (key, contents) => void values.set(key as string, contents),
    exists: async (key) => values.has(key as string),
    delete: async (key) => values.delete(key as string),
    list: async () => [...values.keys()] as DocKey[],
    runExclusive: async (_key, task) => task(),
  };
}

const CODEX = externalEngineOf('codex')!;

function missingProgram(): Promise<DuplexProcess> {
  return Promise.reject(Object.assign(new Error('示例'), { code: 'ENOENT' }));
}

function contextOf(
  docs: DocStore,
  launch: (options: PluginProcessLaunch) => Promise<DuplexProcess>,
): PluginBackgroundServiceContext {
  return {
    home: '/tmp/topos-external-engine-check',
    environment: {},
    runtime: { docs } as NonNullable<PluginBackgroundServiceContext['runtime']>,
    processes: { launch },
  };
}

describe('按引擎的检查结论', () => {
  it('检查 control 认得引擎的合成档案：按引擎的程序启动，结论以引擎标识落盘', async () => {
    const docs = memoryDocs();
    const launches: PluginProcessLaunch[] = [];
    const contributions = createExternalProfileCheckContributions();
    const handle = await contributions.background.start(
      contextOf(docs, (options) => {
        launches.push(options);
        return missingProgram();
      }),
    );
    const id = engineProfile(CODEX, '').id;
    try {
      const checked = await contributions.control.handle({ home: '/tmp' }, 'external-agent.check', {
        id,
      });
      expect(checked).toMatchObject({ profileId: id, state: 'not-installed' });
      expect(launches.map((one) => one.executableId)).toContain('codex');
      expect((await readExternalConfig(docs)).checks.map((one) => one.profileId)).toEqual([id]);
    } finally {
      await handle.close();
    }
  });

  it('任务成功刷新引擎结论（换了模型也算同一款程序）', async () => {
    const docs = memoryDocs();
    await recordExternalCheck(
      docs,
      {
        profileId: engineProfile(CODEX, '').id,
        state: 'not-installed',
        checkedAt: 1,
        guideUrl: '',
      },
      engineProfile(CODEX, ''),
    );
    await recordExternalSuccess(docs, engineProfile(CODEX, '示例模型'), 5);
    const check = (await readExternalConfig(docs)).checks.find(
      (one) => one.profileId === engineProfile(CODEX, '').id,
    );
    expect(check?.state).toBe('ready');
  });

  it('不认识的引擎标识的结论读出时丢弃', async () => {
    const docs = memoryDocs();
    await recordExternalCheck(
      docs,
      { profileId: engineProfile(CODEX, '').id, state: 'ready', checkedAt: 1, guideUrl: '' },
      engineProfile(CODEX, ''),
    );
    // 系统配置只有这一份文档；本插件的配置在它的 extensions 命名空间下。
    const [key] = [...docs.values.keys()];
    const stored = JSON.parse(docs.values.get(key!)!) as {
      extensions: Record<string, { checks: Record<string, unknown>[] }>;
    };
    const own = stored.extensions[EXTERNAL_AGENT_NAMESPACE]!;
    own.checks.push({ ...own.checks[0], profileId: 'engine:示例引擎乙' });
    docs.values.set(key!, JSON.stringify(stored));
    expect((await readExternalConfig(docs)).checks.map((one) => one.profileId)).toEqual([
      engineProfile(CODEX, '').id,
    ]);
  });
});
