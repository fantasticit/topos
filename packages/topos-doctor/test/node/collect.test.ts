/**
 * 三项合起来跑一遍。
 *
 * 这一层唯一的分量是：**一项探测失败不把整条自检带下水**。自检存在的意义就是在
 * 环境不全时告诉你缺了什么；它自己先崩掉，等于把"哪里坏了"换成了"整个都坏了"。
 */
import { mkdtempSync, realpathSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { createProcessContext } from '@topos/core';
import type { ProcessContext, SandboxSeam } from '@topos/core';
import { afterEach, describe, expect, it } from 'vitest';

import type { SettingSources } from '@/facts.js';
import { probeDoctor } from '@/node/collect.js';

const USER = 'local';
const trash: string[] = [];

const SOURCES: SettingSources = {
  userId: 'env',
  workspaceId: 'env',
  baseUrl: 'env',
  apiKey: 'env',
  model: 'env',
};

/** 一个说得出档位的沙箱替身。真沙箱那一档在 `topos-cli` 的用例里。 */
const SANDBOX: SandboxSeam = {
  confine(argv) {
    return {
      backend: 'fake-backend',
      argv,
      enforcement: 'full',
      denialSignatures: [],
      runnerFailureRules: [],
    };
  },
};

function makeRuntime(): ProcessContext {
  const home = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'topos-doctor-')));
  trash.push(home);
  return createProcessContext({ home, homedir: home, env: { HOME: home }, sandbox: SANDBOX });
}

afterEach(async () => {
  await Promise.all(
    trash.splice(0).map((dir) => rm(dir, { recursive: true, force: true }).catch(() => undefined)),
  );
});

describe('三项合起来', () => {
  it('端点探针炸了，沙箱与技能照常给出结论', async () => {
    const runtime = makeRuntime();
    try {
      const facts = await probeDoctor({
        runtime,
        userId: USER,
        workspaceId: 'never-created',
        requiredEnforcement: 'partial',
        skillsOf: () => ({ list: async () => [] }),
        endpoint: { baseUrl: 'http://127.0.0.1:1/v1', missing: [], sources: SOURCES },
        probeEndpoint: () => Promise.reject(new Error('探针实现有 bug')),
      });

      expect([facts.endpoint.reachable, facts.sandbox.available, facts.skills.discovered]).toEqual([
        false,
        true,
        false,
      ]);
    } finally {
      runtime.dispose();
    }
  });

  /**
   * **沙箱探的是这份运行时的接缝**，不是另开一个。
   *
   * 另开的话，自检探的是一棵别的目录树里的沙箱——两句都对，合起来解释不通。
   */
  it('沙箱走的是传进来那份运行时的接缝，档位原样带出', async () => {
    const runtime = makeRuntime();
    try {
      const facts = await probeDoctor({
        runtime,
        userId: USER,
        workspaceId: 'never-created',
        requiredEnforcement: 'full',
        skillsOf: () => ({ list: async () => [] }),
        endpoint: { baseUrl: undefined, missing: ['TOPOS_MODEL'], sources: SOURCES },
      });

      expect([facts.sandbox.backend, facts.sandbox.enforcement, facts.sandbox.required]).toEqual([
        'fake-backend',
        'full',
        'full',
      ]);
    } finally {
      runtime.dispose();
    }
  });

  it('没解析出端点时一个请求都不发', async () => {
    const runtime = makeRuntime();
    let probed = 0;
    try {
      await probeDoctor({
        runtime,
        userId: USER,
        workspaceId: 'never-created',
        requiredEnforcement: 'partial',
        skillsOf: () => ({ list: async () => [] }),
        endpoint: { baseUrl: undefined, missing: ['TOPOS_BASE_URL'], sources: SOURCES },
        probeEndpoint: async () => {
          probed += 1;
          return { ok: true, detail: '' };
        },
      });

      expect(probed).toBe(0);
    } finally {
      runtime.dispose();
    }
  });
});
