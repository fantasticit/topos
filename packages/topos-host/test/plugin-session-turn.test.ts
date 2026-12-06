/**
 * 按轮认领的运行记账，穿过真实 Host 的提交入口与会话控制端口：
 *
 * - 按轮认领（不持有会话）的一句：平台以交给认领者的 `turn.runId` 发运行开始帧；认领者
 *   `settled` 时先往日志写 `run.settled`（带 `claimedBy`、墙钟耗时），再发运行结束帧；
 *   `session.replay` 据此给出这一轮的耗时与状态。
 * - 整会话持有的认领不记轮（保持既有行为）。
 * - 认领被平台收回（插件这一代排空）时，开着的一轮按中止关上。
 *
 * 夹具中性：示例认领插件只认领以「交给插件」开头的一句；断言落在帧与日志上，不断言文案。
 */
import { writeFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { openSessionLog } from '@topos/core';
import {
  sessionInputContribution,
  type PluginIdentity,
  type PluginSessionInputContext,
} from '@topos/plugin-node-api';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';

import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';
import { createPluginSessionControl } from '@/plugin-session-control.js';
import type { RunSubmit } from '@/types.js';

import { provisionModel, withHost } from '@test/support.js';
import { syntheticPluginCatalog, syntheticPluginManifest } from '@test/synthetic-plugin.js';

const CLAIMER: PluginIdentity = { id: '@fixture/claimer', version: '0.0.1', generation: 1 };
const CATALOG = syntheticPluginCatalog([
  syntheticPluginManifest({ id: CLAIMER.id, key: 'claimer' }),
]);
const SESSION = { sessionId: 's1', workspaceId: 'w1' };

function fixture(hold = false) {
  const registry = createPluginContributionRegistry();
  const seen: PluginSessionInputContext[] = [];
  registry.register(
    CLAIMER,
    'session-input',
    'main',
    sessionInputContribution({
      async claim(context) {
        seen.push(context);
        if (!context.input.text.startsWith('交给插件')) {
          return { kind: 'unclaimed' };
        }
        return hold
          ? { kind: 'claimed', start: () => undefined, holdSession: true }
          : { kind: 'claimed', start: () => undefined };
      },
    }),
  );
  return { registry, seen };
}

async function prepared(host: ToposHost) {
  await host.createWorkspace('w1', 'w1');
  host.selectWorkspace('w1');
  await provisionModel(host);
  await host.createSession('s1', 'w1');
  const frames: { runId: string; event: { type: string; [key: string]: unknown } }[] = [];
  const emit = host.emitFrame.bind(host);
  vi.spyOn(host, 'emitFrame').mockImplementation((sessionId, frame) => {
    if (frame.kind === 'event') {
      frames.push({ runId: frame.runId, event: frame.event as never });
    }
    emit(sessionId, frame);
  });
  return frames;
}

async function rpc(host: ToposHost, method: string, params: Record<string, unknown>) {
  const response = await dispatchControl(host, { jsonrpc: '2.0', id: 1, method, params });
  if ('error' in response) {
    throw Object.assign(new Error(response.error.message), response.error.data);
  }
  return response.result as Record<string, unknown>;
}

const submit = (text: string) => ({ sessionId: 's1', text, sandboxMode: 'read-only' });

async function settledIn(host: ToposHost) {
  const log = openSessionLog({ store: (await host.workspaceOf('w1')).events, sessionId: 's1' });
  return (await log.records())
    .map(({ value }) => value)
    .filter((value) => value.type === 'run.settled');
}

const lifecycle = (frames: Awaited<ReturnType<typeof prepared>>) =>
  frames.filter(({ event }) => event.type === 'run.started' || event.type === 'run.finished');

describe('按轮认领的运行记账', () => {
  it('开始帧与结束帧用交给认领者的轮次标识；收场先落盘再发结束帧，带墙钟耗时', async () => {
    const f = fixture();
    const calls: RunSubmit[] = [];
    await withHost(
      async (host) => {
        const frames = await prepared(host);
        // 墙钟只钉住认领启动与收场两刻，耗时才可断言成确切的数。
        const clock = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
        await rpc(host, 'session.submit', submit('交给插件：第一句'));
        const runId = f.seen[0]!.turn.runId;
        expect(lifecycle(frames)).toEqual([
          { runId, event: { type: 'run.started', runId, sessionId: 's1' } },
        ]);

        const control = createPluginSessionControl(host, CLAIMER);
        control.setPhase(SESSION, 'idle');
        clock.mockReturnValue(1_001_500);
        await control.settled(SESSION);
        clock.mockRestore();

        const finished = lifecycle(frames)[1]!;
        expect(finished.runId).toBe(runId);
        expect(finished.event).toMatchObject({ type: 'run.finished', status: 'ok' });
        expect(finished.event.usage).toMatchObject({
          inputTokens: 0,
          outputTokens: 0,
          wallMs: 1500,
        });
        expect(await settledIn(host)).toEqual([
          expect.objectContaining({
            runId,
            status: 'ok',
            steps: 0,
            claimedBy: CLAIMER.id,
            usage: expect.objectContaining({ wallMs: 1500 }),
          }),
        ]);
        const replay = await rpc(host, 'session.replay', { sessionId: 's1', workspaceId: 'w1' });
        expect((replay.replay as { runs: unknown }).runs).toEqual([
          expect.objectContaining({ runId, status: 'ok', durationMs: 1500 }),
        ]);
        expect(control.owns(SESSION)).toBe(false);
        expect(calls).toEqual([]);
      },
      {
        driver: async (_host, run) => void calls.push(run),
        pluginContributions: f.registry,
        pluginCatalog: CATALOG,
      },
    );
  });

  it('收场状态按认领者的汇报记；不给按 ok', async () => {
    for (const status of ['error', 'interrupted'] as const) {
      const f = fixture();
      await withHost(
        async (host) => {
          const frames = await prepared(host);
          await rpc(host, 'session.submit', submit('交给插件'));
          await createPluginSessionControl(host, CLAIMER).settled(SESSION, { status });
          expect(lifecycle(frames)[1]?.event).toMatchObject({ type: 'run.finished', status });
          expect(await settledIn(host)).toEqual([expect.objectContaining({ status })]);
        },
        { pluginContributions: f.registry, pluginCatalog: CATALOG },
      );
    }
  });

  it('整会话持有的认领不记轮：没有生命周期帧，也不写收场', async () => {
    const f = fixture(true);
    await withHost(
      async (host) => {
        const frames = await prepared(host);
        await rpc(host, 'session.submit', submit('交给插件'));
        await createPluginSessionControl(host, CLAIMER).settled(SESSION);
        expect(lifecycle(frames)).toEqual([]);
        expect(await settledIn(host)).toEqual([]);
      },
      { pluginContributions: f.registry, pluginCatalog: CATALOG },
    );
  });

  it('认领者这一轮改过工作区文件：收场时记成这一轮的改动（U07）', async () => {
    const f = fixture();
    await withHost(
      async (host) => {
        await prepared(host);
        const root = (await host.workspaceOf('w1')).scope.root;
        await rpc(host, 'session.submit', submit('交给插件：改个文件'));
        const runId = f.seen[0]!.turn.runId;
        writeFileSync(path.join(root, 'by-claimer.txt'), '认领者写的');

        await createPluginSessionControl(host, CLAIMER).settled(SESSION);

        const params = { workspaceId: 'w1', sessionId: 's1' };
        const listed = await rpc(host, 'session.changes.list', params);
        expect(listed.turns).toMatchObject([{ runId }]);
      },
      { pluginContributions: f.registry, pluginCatalog: CATALOG },
    );
  });

  it('没被认领的一句交主模型：不发认领轮次的帧', async () => {
    const f = fixture();
    const calls: RunSubmit[] = [];
    await withHost(
      async (host) => {
        const frames = await prepared(host);
        await rpc(host, 'session.submit', submit('普通一句'));
        expect(calls.map((call) => call.text)).toEqual(['普通一句']);
        expect(lifecycle(frames)).toEqual([]);
      },
      {
        driver: async (_host, run) => void calls.push(run),
        pluginContributions: f.registry,
        pluginCatalog: CATALOG,
      },
    );
  });
});
