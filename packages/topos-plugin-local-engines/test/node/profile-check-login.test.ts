/**
 * 检查服务上的两处切片 B 接线：登录三个方法经同一个后台服务起登录进程；撤销或未授权（落盘结论
 * 为「需要程序授权」）后列模型不给行，即使常驻进程交得出目录。
 */
import { describe, expect, it } from 'vitest';

import type { DocKey, DocStore } from '@topos/core';
import type {
  DuplexProcess,
  PluginBackgroundServiceContext,
  PluginProcessLaunch,
} from '@topos/plugin-node-api';

import { recordExternalCheck } from '@/config.js';
import { engineCheckProfile, externalEngineOf } from '@/engine/engines.js';
import { LOCAL_ENGINES_LOGIN_REQUEST } from '@/node/engine-login.js';
import {
  createExternalProfileCheckContributions,
  ENGINE_LOGIN_METHODS,
} from '@/node/profile-check-control.js';

const CODEX = externalEngineOf('codex')!;
const CODEX_PROFILE = engineCheckProfile(CODEX);

function memoryDocs(): DocStore {
  const values = new Map<string, string>();
  return {
    read: async (key) => values.get(key as string) ?? null,
    write: async (key, contents) => void values.set(key as string, contents),
    exists: async (key) => values.has(key as string),
    delete: async (key) => values.delete(key as string),
    list: async () => [...values.keys()] as DocKey[],
    runExclusive: async (_key, task) => task(),
  };
}

function pending(): DuplexProcess {
  let resolve!: (exit: { code: number | null }) => void;
  const exited = new Promise<{ code: number | null }>((done) => {
    resolve = done;
  });
  return {
    exited,
    async write() {},
    end() {},
    async stop() {
      resolve({ code: null });
    },
  };
}

function contextOf(
  docs: DocStore,
  launch: (options: PluginProcessLaunch) => Promise<DuplexProcess>,
): PluginBackgroundServiceContext {
  return {
    home: '/tmp/topos-local-engines-login',
    environment: { HOME: '/tmp/topos-local-engines-login' },
    runtime: { docs } as NonNullable<PluginBackgroundServiceContext['runtime']>,
    processes: { launch },
  };
}

describe('检查服务上的登录与列模型闸', () => {
  it('登录：开始经登录请求起进程，读进度，取消结束进程', async () => {
    const launches: PluginProcessLaunch[] = [];
    const contributions = createExternalProfileCheckContributions();
    const handle = await contributions.background.start(
      contextOf(memoryDocs(), async (options) => {
        launches.push(options);
        return pending();
      }),
    );
    const call = (method: string) =>
      contributions.control.handle({ home: '/tmp' }, method, { id: CODEX_PROFILE.id });
    try {
      await expect(call(ENGINE_LOGIN_METHODS.start)).resolves.toEqual({ phase: 'starting' });
      expect(launches.map((one) => [one.requestId, one.executableId])).toEqual([
        [LOCAL_ENGINES_LOGIN_REQUEST, 'codex'],
      ]);
      await call(ENGINE_LOGIN_METHODS.cancel);
      await expect.poll(() => call(ENGINE_LOGIN_METHODS.status)).toEqual({ phase: 'cancelled' });
    } finally {
      await handle.close();
    }
  });

  it('落盘结论为「需要程序授权」时列模型一行不给，也不去问常驻进程', async () => {
    const docs = memoryDocs();
    await recordExternalCheck(
      docs,
      {
        profileId: CODEX_PROFILE.id,
        state: 'permission-required',
        cause: 'grant-missing',
        checkedAt: Date.now(),
        guideUrl: 'https://127.0.0.1/guide',
      },
      CODEX_PROFILE,
    );
    let asked = 0;
    const contributions = createExternalProfileCheckContributions(() => {
      asked += 1;
      return Promise.resolve([{ id: 'gpt', label: 'gpt', ready: true }] as never);
    });
    const handle = await contributions.background.start(contextOf(docs, async () => pending()));
    try {
      const result = await contributions.control.handle({ home: '/tmp' }, CODEX.models, {
        engineId: CODEX.id,
      });
      expect(result).toEqual({ models: [] });
      expect(asked).toBe(0);
    } finally {
      await handle.close();
    }
  });

  it('结论可用时照常读常驻进程的目录', async () => {
    const docs = memoryDocs();
    await recordExternalCheck(
      docs,
      {
        profileId: CODEX_PROFILE.id,
        state: 'ready',
        checkedAt: Date.now(),
        guideUrl: 'https://127.0.0.1/guide',
      },
      CODEX_PROFILE,
    );
    const rows = [{ id: 'gpt', label: 'gpt', ready: true }];
    const contributions = createExternalProfileCheckContributions(() =>
      Promise.resolve(rows as never),
    );
    const handle = await contributions.background.start(contextOf(docs, async () => pending()));
    try {
      await expect(
        contributions.control.handle({ home: '/tmp' }, CODEX.models, { engineId: CODEX.id }),
      ).resolves.toEqual({ models: rows });
    } finally {
      await handle.close();
    }
  });
});
