/**
 * Codex 继承用户自己的配置目录（X4，2026-12-05 推翻「私有 CODEX_HOME 隔离」裁决）：
 * 经平台授权的检查进程与用户运行时里起的 Codex（额度探测、常驻进程、单轮执行共用同一个监督口）
 * 都不再换成本插件的私有目录。用户显式设了 `CODEX_HOME` 时两条路都原样带上它，没设时都不带，
 * 由 Codex 自己落到 `~/.codex`——用户全局的 MCP、技能与 AGENTS.md 因此照常生效。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createProcessContext, openSessionContext, openWorkspaceContext } from '@topos/core';
import type { PluginProcessLaunch } from '@topos/plugin-node-api';
import { describe, expect, it } from 'vitest';

import { engineCheckProfile, externalEngineOf } from '@/engine/engines.js';
import { createExternalHostFacade, createExternalOwnedRuntime } from '@/node/host-runtime.js';
import {
  createExternalProfileCheckContributions,
  EXTERNAL_PROFILE_CHECK_METHOD,
} from '@/node/profile-check-control.js';
import type { ProcessLaunch } from '@/ports.js';
import { fakeAppServer } from '@test/fixtures/engine/fake-codex-app-server.js';
import { fakeClaudeCli } from '@test/fixtures/engine/fake-claude-cli.js';

async function home() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'topos-codex-user-config-'));
  const context = createProcessContext({ home: path.join(root, 'topos'), homedir: root });
  return { root, context };
}

async function checkLaunches(environment: Record<string, string>) {
  const { root, context } = await home();
  const launches: PluginProcessLaunch[] = [];
  const contributions = createExternalProfileCheckContributions();
  const handle = await contributions.background.start({
    home: root,
    userId: 'local',
    environment: { HOME: root, PATH: '/usr/bin', ...environment },
    runtime: context,
    processes: {
      async launch(options) {
        launches.push(options);
        throw Object.assign(new Error('denied'), { code: 'grant-missing-or-revoked' });
      },
    },
  });
  try {
    for (const engine of ['codex', 'claude-cli']) {
      await contributions.control.handle({ home: root }, EXTERNAL_PROFILE_CHECK_METHOD, {
        id: engineCheckProfile(externalEngineOf(engine)!).id,
      });
    }
    return launches.map((one) => [one.executableId, one.literalEnv]);
  } finally {
    await handle.close();
    context.dispose();
    await rm(root, { recursive: true, force: true });
  }
}

async function runtimeCodexHomes(env: Record<string, string>) {
  const { root, context } = await home();
  const codex = fakeAppServer({
    onRequest(child, message) {
      const results: Record<string, unknown> = {
        'account/read': { account: { type: 'chatgpt', email: null, planType: 'plus' } },
        'account/rateLimits/read': {
          rateLimits: { primary: { usedPercent: 30, windowDurationMins: 10080 } },
        },
      };
      const result = results[message.method ?? ''];
      if (result !== undefined) {
        child.launch.stdout(
          new TextEncoder().encode(`${JSON.stringify({ id: message.id, result })}\n`),
        );
      }
      return result !== undefined;
    },
  });
  const claude = fakeClaudeCli({});
  const open = (workspaceId: string) =>
    openWorkspaceContext(context, { userId: 'local', workspaceId, createIfMissing: true });
  const runtime = createExternalOwnedRuntime({
    context,
    userId: 'local',
    lifecycleId: 'lifecycle',
    pid: process.pid,
    env: { HOME: root, ...env },
    processes: {
      access: {
        launch: (options: ProcessLaunch) =>
          options.command === 'codex' ? codex.launch(options) : claude.launch(options),
      },
      close: async () => {},
    },
    ownerAlive: () => false,
    openWorkspace: open,
    openSession: async (workspaceId, sessionId) =>
      openSessionContext(await open(workspaceId), { sessionId }),
    abortConversations: () => undefined,
    emitWork: () => () => undefined,
    notify: () => undefined,
    audit: async () => undefined,
  });
  const facade = createExternalHostFacade(runtime);
  try {
    await facade.readEngineQuota('codex');
    return codex.processes.map((child) => child.launch.env.CODEX_HOME);
  } finally {
    await runtime.close();
    context.dispose();
    await rm(root, { recursive: true, force: true });
  }
}

describe('Codex 继承用户配置目录', () => {
  it('检查进程：用户没设 CODEX_HOME 时两款程序都不带字面量环境变量', async () => {
    expect(await checkLaunches({})).toEqual([
      ['codex', undefined],
      ['claude', undefined],
    ]);
  });

  it('检查进程：用户设了 CODEX_HOME 时只给 Codex 原样带上', async () => {
    expect(await checkLaunches({ CODEX_HOME: '/opt/codex-config' })).toEqual([
      ['codex', { CODEX_HOME: '/opt/codex-config' }],
      ['claude', undefined],
    ]);
  });

  it('用户运行时：Codex 用用户自己的 CODEX_HOME，没设就不带', async () => {
    expect(await runtimeCodexHomes({ CODEX_HOME: '/opt/codex-config' })).toEqual([
      '/opt/codex-config',
    ]);
    expect(await runtimeCodexHomes({})).toEqual([undefined]);
  });
});
