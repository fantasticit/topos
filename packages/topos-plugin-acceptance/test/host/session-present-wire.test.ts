/**
 * 会话呈现端口（U18）穿过真实 Host：合成插件在生命周期里拿到按自己身份签发的端口，
 * 呈现的帧先落盘（本插件命名空间、封存 agent-events 与 none）再推给订阅者；重开会话
 * 由 core 原样重放并按轮次归组；插件撤销后残留端口被拒，而已落盘的帧照样重放。
 */
import { describe, expect, it } from 'vitest';

import { deriveMessages, openSessionLog, type SessionEvent } from '@topos/core';
import {
  parseServerFrame,
  runScopedReplayFrameOf,
  unknownAgentEvent,
  type ServerFrame,
} from '@topos/core/protocol';
import { parseToposPluginManifest, pluginEventType } from '@topos/plugin-contract';
import type { PluginScopeContext, PluginSessionPresenter } from '@topos/plugin-node-api';

import { replayHistoryInto } from '@/history-replay.js';
import { openHostPluginUserScope } from '@/plugin-data-scopes.js';
import type { AgentEnvelope } from '@/types.js';
import { startRuntimePlugins } from '@host-test/runtime-plugins.js';
import { openWorkspace, withHost } from '@host-test/support.js';

const OWNER = '@fixture/presenter';
const SESSION_ID = 'presented';
const TARGET = { sessionId: SESSION_ID, workspaceId: 'w1' };
const PRIVATE = unknownAgentEvent('fixture.private-frame', {
  type: 'fixture.private-frame',
  text: '私有帧正文',
});

const manifest = parseToposPluginManifest(
  JSON.stringify({
    name: OWNER,
    version: '0.0.1',
    toposPlugin: {
      protocol: '1.0',
      runtime: { entry: 'dist/plugin.js' },
      capability: {
        key: 'presenter',
        title: 'presenter',
        description: 'presenter fixture',
        defaultEnabled: true,
        dependencies: [],
        requires: [],
        modelSlots: [],
      },
      declares: {
        tools: [],
        prompts: [],
        controls: [],
        surfaces: [],
        appActions: [],
        events: [],
        interceptors: [],
        backgroundServices: [],
        providedSlots: [],
        consumedSlots: [],
        lifecycles: [{ id: 'main' }],
      },
    },
  }),
);

function envelopeFrames(envelope: AgentEnvelope): readonly unknown[] {
  if (envelope.type === 'frame') {
    return [envelope.frame];
  }
  return envelope.type === 'frames' ? envelope.frames : [];
}

function framesOf(envelopes: readonly AgentEnvelope[]): readonly ServerFrame[] {
  return envelopes.flatMap(envelopeFrames).flatMap((value) => {
    const decoded = parseServerFrame(value);
    return decoded.ok ? [decoded.frame] : [];
  });
}

describe('会话呈现端口穿过真实 Host', () => {
  it('先落盘再推送、重放按轮次归组、永不进模型；撤销后旧端口被拒而记录照样重放', async () => {
    let presenter: PluginSessionPresenter | undefined;
    const fixture = await startRuntimePlugins([
      {
        manifest,
        activate(registrar) {
          registrar.register('lifecycle', 'main', {
            openUser(context: PluginScopeContext<'user'>) {
              presenter = context.presentation;
              return { close() {} };
            },
          });
        },
      },
    ]);
    try {
      await withHost(
        async (host) => {
          await openWorkspace(host);
          await host.createSession(SESSION_ID, 'w1');
          const live: AgentEnvelope[] = [];
          const listener = (envelope: AgentEnvelope): void => {
            live.push(envelope);
          };
          const stop = host.onEnvelope(listener);
          host.attach(listener, SESSION_ID);
          await openHostPluginUserScope(host);
          expect(presenter).toBeDefined();

          await presenter!.present(TARGET, [PRIVATE], {
            runId: 'turn-1',
            payload: { mine: 1 },
          });
          await presenter!.present(TARGET, [{ type: 'notice', level: 'info', message: '只推送' }], {
            delivery: 'live',
          });
          await expect(
            presenter!.present(TARGET, [{ type: 'run.finished', status: 'ok' } as never]),
          ).rejects.toMatchObject({ code: 'PLUGIN_PRESENTATION_INVALID' });
          // 先写后发：落盘失败（载荷不是对象）时一帧都不许推给客户端。
          await expect(
            presenter!.present(
              TARGET,
              [{ type: 'notice', level: 'info', message: '落盘失败的帧' }],
              { payload: [] as never },
            ),
          ).rejects.toMatchObject({ code: 'PLUGIN_PRESENTATION_INVALID' });

          const workspace = await host.workspaceOf('w1');
          const records = await openSessionLog({
            store: workspace.events,
            sessionId: SESSION_ID,
          }).records();
          const presented = records.filter((record) => record.value.type === 'extension') as {
            value: Extract<SessionEvent, { type: 'extension' }>;
          }[];
          // 只有「落盘并推送」那一次进了日志：命名空间取调用方身份，模型判定封存 none。
          expect(presented).toHaveLength(1);
          expect(presented[0]?.value).toMatchObject({
            extType: pluginEventType(OWNER, 'presentation'),
            payload: { mine: 1 },
            modelProjection: { version: 1, kind: 'none' },
            uiPresentation: {
              version: 1,
              kind: 'agent-events',
              events: [PRIVATE],
              runId: 'turn-1',
            },
          });
          expect(deriveMessages(SESSION_ID, records).messages).toEqual([]);
          const liveFrames = framesOf(live);
          expect(
            liveFrames.find((frame) => frame.kind === 'event' && frame.event === undefined),
          ).toBeUndefined();
          expect(
            liveFrames.some(
              (frame) => frame.runId === 'turn-1' && JSON.stringify(frame).includes('私有帧正文'),
            ),
          ).toBe(true);
          expect(JSON.stringify(liveFrames)).toContain('只推送');
          expect(JSON.stringify(liveFrames)).not.toContain('落盘失败的帧');

          const replayed = async () => {
            const envelopes: AgentEnvelope[] = [];
            await replayHistoryInto({
              workspace,
              sessionId: SESSION_ID,
              emit: (envelope) => {
                envelopes.push(envelope);
                return true;
              },
            });
            // 重放信封是内存对象（未经线上编码），直接读帧里的事件。
            return envelopes.flatMap((envelope) =>
              envelope.type === 'frames'
                ? envelope.frames.map((frame) =>
                    runScopedReplayFrameOf((frame as { readonly event?: unknown }).event),
                  )
                : [],
            );
          };
          expect(await replayed()).toContainEqual({ event: PRIVATE, runId: 'turn-1' });

          stop();
          await fixture.runtime.revoke();
          await expect(presenter!.present(TARGET, [PRIVATE])).rejects.toMatchObject({
            code: 'PLUGIN_PRESENTATION_UNAVAILABLE',
          });
          // owner 已撤销：重放只读封存字节，帧一个不少。
          expect(await replayed()).toContainEqual({ event: PRIVATE, runId: 'turn-1' });
        },
        { pluginCatalog: fixture.runtime.catalog, pluginContributions: fixture.runtime.registry },
      );
    } finally {
      await fixture.dispose();
    }
  });
  it('只留作记录的帧（transcript: false）落盘供回读，不推送、重放不进转录', async () => {
    let presenter: PluginSessionPresenter | undefined;
    const fixture = await startRuntimePlugins([
      {
        manifest,
        activate(registrar) {
          registrar.register('lifecycle', 'main', {
            openUser(context: PluginScopeContext<'user'>) {
              presenter = context.presentation;
              return { close() {} };
            },
          });
        },
      },
    ]);
    try {
      await withHost(
        async (host) => {
          await openWorkspace(host);
          await host.createSession(SESSION_ID, 'w1');
          const live: AgentEnvelope[] = [];
          const listener = (envelope: AgentEnvelope): void => {
            live.push(envelope);
          };
          const stop = host.onEnvelope(listener);
          await host.attach(listener, SESSION_ID);
          await openHostPluginUserScope(host);

          await presenter!.present(TARGET, [PRIVATE], {
            runId: 'turn-1',
            correlation: { key: 'wi-1' },
            transcript: false,
          });
          await expect(
            presenter!.present(TARGET, [PRIVATE], { transcript: false, delivery: 'live' }),
          ).rejects.toMatchObject({ code: 'PLUGIN_PRESENTATION_INVALID' });

          const workspace = await host.workspaceOf('w1');
          const records = await openSessionLog({
            store: workspace.events,
            sessionId: SESSION_ID,
          }).records();
          expect(
            records.some(
              (record) =>
                record.value.type === 'extension' &&
                JSON.stringify(record.value.uiPresentation).includes('"transcript":false'),
            ),
          ).toBe(true);
          expect(JSON.stringify(framesOf(live))).not.toContain('私有帧正文');
          const envelopes: AgentEnvelope[] = [];
          await replayHistoryInto({
            workspace,
            sessionId: SESSION_ID,
            emit: (envelope) => {
              envelopes.push(envelope);
              return true;
            },
          });
          expect(JSON.stringify(envelopes)).not.toContain('私有帧正文');
          stop();
        },
        { pluginCatalog: fixture.runtime.catalog, pluginContributions: fixture.runtime.registry },
      );
    } finally {
      await fixture.dispose();
    }
  });
});
