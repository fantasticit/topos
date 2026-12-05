/**
 * 私有 `CODEX_HOME` 的接线：经平台授权的检查进程（字面量环境变量）与用户运行时里起的 Codex
 * （额度探测、常驻进程、单轮执行共用同一个监督口）带的是同一个目录；Claude 不受影响。
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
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
import { EXTERNAL_AGENT_DATA_DIR } from '@/scope.js';
import { fakeAppServer } from '@test/fixtures/engine/fake-codex-app-server.js';
import { fakeClaudeCli } from '@test/fixtures/engine/fake-claude-cli.js';

async function signedInHome() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'topos-codex-home-wire-'));
  await mkdir(path.join(root, '.codex'), { recursive: true });
  await writeFile(path.join(root, '.codex', 'auth.json'), '{}\n');
  const context = createProcessContext({ home: path.join(root, 'topos'), homedir: root });
  const expected = path.join(
    context.layout.user('local').dataDir(EXTERNAL_AGENT_DATA_DIR),
    'codex-home',
  );
  return { root, context, expected };
}

describe.skipIf(process.platform === 'win32')('私有 CODEX_HOME 接线', () => {
  it('检查进程经平台授权启动：Codex 带字面量 CODEX_HOME，Claude 不带', async () => {
    const { root, context, expected } = await signedInHome();
    const launches: PluginProcessLaunch[] = [];
    const contributions = createExternalProfileCheckContributions();
    const handle = await contributions.background.start({
      home: root,
      userId: 'local',
      environment: { HOME: root, PATH: '/usr/bin' },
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
      expect(launches.map((one) => [one.executableId, one.literalEnv])).toEqual([
        ['codex', { CODEX_HOME: expected }],
        ['claude', undefined],
      ]);
    } finally {
      await handle.close();
      context.dispose();
      await rm(root, { recursive: true, force: true });
    }
  });

  it('用户运行时里起的 Codex 带同一个 CODEX_HOME，盖过宿主环境里的那一个', async () => {
    const { root, context, expected } = await signedInHome();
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
      env: { HOME: root, CODEX_HOME: path.join(root, '.codex') },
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
      await facade.readEngineQuota('claude-cli').catch(() => undefined);
      expect(codex.processes.map((child) => child.launch.env.CODEX_HOME)).toEqual([expected]);
      expect(claude.launches.map((launch) => launch.env.CODEX_HOME)).toEqual([
        path.join(root, '.codex'),
      ]);
    } finally {
      await runtime.close();
      context.dispose();
      await rm(root, { recursive: true, force: true });
    }
  });
});
