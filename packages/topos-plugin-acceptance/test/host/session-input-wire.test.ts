/**
 * 会话输入认领（U19）穿过真实激活与真实 Host：合成插件经 bundled 加载、清单声明对账后
 * 才拿得到认领位与会话控制端口；认领后平台回显并切 running，收场后平台收回会话；
 * 别的插件在它持有期间接管不了。
 */
import { describe, expect, it, vi } from 'vitest';

import { openSessionLog, sessionHolderOf } from '@topos/core';
import { parseToposPluginManifest } from '@topos/plugin-contract';
import {
  sessionInputContribution,
  type PluginRegistrar,
  type PluginScopeContext,
  type PluginSessionControl,
  type PluginSessionInputContext,
} from '@topos/plugin-node-api';

import { openHostPluginUserScope } from '@/plugin-data-scopes.js';
import { sessionHolderFor } from '@/session-input-claim.js';
import { startRuntimePlugins } from '@host-test/runtime-plugins.js';
import { openWorkspace, provisionModel, withHost } from '@host-test/support.js';

const SESSION = { sessionId: 'claimed', workspaceId: 'w1' };

function manifestOf(id: string, key: string) {
  return parseToposPluginManifest(
    JSON.stringify({
      name: id,
      version: '0.0.1',
      toposPlugin: {
        protocol: '1.0',
        runtime: { entry: 'dist/plugin.js' },
        capability: {
          key,
          title: key,
          description: `${key} fixture`,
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
          sessionInputs: [{ id: 'main' }],
        },
      },
    }),
  );
}

describe('会话输入认领穿过真实激活', () => {
  it('认领、回显、排队后放行、收场交还；持有期间别的插件接管被拒', async () => {
    const controls = new Map<string, PluginSessionControl>();
    const start = vi.fn();
    const seen: PluginSessionInputContext[] = [];
    const fixtureOf = (id: string, key: string, claims: boolean) => ({
      manifest: manifestOf(id, key),
      activate(registrar: PluginRegistrar) {
        registrar.register('lifecycle', 'main', {
          openUser(context: PluginScopeContext<'user'>) {
            if (context.sessionControl !== undefined) {
              controls.set(id, context.sessionControl);
            }
            return { close() {} };
          },
        });
        registrar.register(
          'session-input',
          'main',
          sessionInputContribution({
            async claim(context) {
              seen.push(context);
              if (!claims || !context.input.text.startsWith('交给插件')) {
                return { kind: 'unclaimed' };
              }
              // 会话正忙时先交平台排队；放行时平台带回私有状态再问一次。
              return context.phase === 'running' && !context.fromQueue
                ? { kind: 'queued', state: { order: 2 } }
                : { kind: 'claimed', start };
            },
          }),
        );
      },
    });
    const fixture = await startRuntimePlugins([
      fixtureOf('@fixture/claimer', 'claimer', true),
      fixtureOf('@fixture/bystander', 'bystander', false),
    ]);
    try {
      await withHost(
        async (host) => {
          await openWorkspace(host);
          await provisionModel(host);
          await host.createSession(SESSION.sessionId, 'w1');
          await openHostPluginUserScope(host);
          const claimer = controls.get('@fixture/claimer')!;
          const bystander = controls.get('@fixture/bystander')!;

          await host.submit(SESSION.sessionId, '交给插件的一句', 'read-only');
          expect(start).toHaveBeenCalledTimes(1);
          expect(host.sessions.require(SESSION.sessionId).phase).toBe('running');
          expect(JSON.stringify(host.sessions.framesAfter(SESSION.sessionId, 0))).toContain(
            '交给插件的一句',
          );
          expect(() => bystander.adopt(SESSION)).toThrow(
            expect.objectContaining({ code: 'PLUGIN_SESSION_NOT_OWNED' }),
          );
          expect(() => bystander.setPhase(SESSION, 'idle')).toThrow(
            expect.objectContaining({ code: 'PLUGIN_SESSION_NOT_OWNED' }),
          );

          await host.submit(SESSION.sessionId, '交给插件的第二句', 'read-only');
          expect(host.sessions.queueOf(SESSION.sessionId).map((item) => item.text)).toEqual([
            '交给插件的第二句',
          ]);
          expect(start).toHaveBeenCalledTimes(1);

          // 认领者收场：平台收回会话并放行队列，第二句带着排队时的私有状态再被认领。
          // `settled` 先落收场记录、再放行，返回的是放行完成的承诺。
          claimer.setPhase(SESSION, 'idle');
          await claimer.settled(SESSION);
          await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(2));
          expect(seen.at(-1)).toMatchObject({ fromQueue: true, input: { state: { order: 2 } } });
          expect(host.sessions.queueOf(SESSION.sessionId)).toEqual([]);
          claimer.setPhase(SESSION, 'idle');
          await claimer.settled(SESSION);
          expect(claimer.owns(SESSION)).toBe(false);
          bystander.adopt(SESSION);
          expect(bystander.owns(SESSION)).toBe(true);

          await fixture.runtime.revoke();
          expect(() => claimer.owns(SESSION)).toThrow(
            expect.objectContaining({ code: 'PLUGIN_SESSION_CONTROL_UNAVAILABLE' }),
          );
        },
        { pluginCatalog: fixture.runtime.catalog, pluginContributions: fixture.runtime.registry },
      );
    } finally {
      await fixture.dispose();
    }
  });

  it('整条归属的会话：归属事实写进日志；认领者缺席即拒绝提交，别的插件截不走，主模型不接', async () => {
    const asked: string[] = [];
    const holderStart = vi.fn();
    const fixture = await startRuntimePlugins(
      [
        { id: '@fixture/holder', key: 'holder', claims: '固定会话' },
        { id: '@fixture/greedy', key: 'greedy', claims: '截走' },
      ].map(({ id, key, claims }) => ({
        manifest: manifestOf(id, key),
        activate(registrar: PluginRegistrar) {
          registrar.register(
            'session-input',
            'main',
            sessionInputContribution({
              async claim(context) {
                asked.push(`${id}:${context.input.text}`);
                if (!context.input.text.startsWith(claims)) {
                  return { kind: 'unclaimed' };
                }
                return id === '@fixture/holder'
                  ? { kind: 'claimed', start: holderStart, holdSession: true }
                  : { kind: 'claimed', start: () => {} };
              },
            }),
          );
        },
      })),
    );
    try {
      await withHost(
        async (host) => {
          await openWorkspace(host);
          await provisionModel(host);
          await host.createSession(SESSION.sessionId, 'w1');
          await host.submit(SESSION.sessionId, '固定会话 第一句', 'read-only');
          expect(holderStart).toHaveBeenCalledTimes(1);
          const workspace = await host.workspaceOf('w1');
          const log = openSessionLog({ store: workspace.events, sessionId: SESSION.sessionId });
          expect(sessionHolderOf(await log.records())).toBe('@fixture/holder');
          host.emitStatus(SESSION.sessionId, 'idle');

          // 已归属：只问归属者，别的插件连被问的机会都没有；归属者不接手也不交主模型。
          asked.length = 0;
          await expect(
            host.submit(SESSION.sessionId, '截走 这一句', 'read-only'),
          ).rejects.toMatchObject({ code: 'SESSION_HOLDER_UNAVAILABLE' });
          expect(asked).toEqual(['@fixture/holder:截走 这一句']);

          // 归属者这一代排空（停用/撤销）：提交一律拒绝并给出通用提示。
          const holder = fixture.runtime.registry
            .list('session-input')
            .find((record) => record.plugin.id === '@fixture/holder')!.plugin;
          await fixture.runtime.registry.drain(holder);
          asked.length = 0;
          await expect(
            host.submit(SESSION.sessionId, '截走 第三句', 'read-only'),
          ).rejects.toMatchObject({
            code: 'SESSION_HOLDER_UNAVAILABLE',
            // 只回错误码与插件标识：给人看的话由 App / 命令行按插件目录拼（design §23.15 ①）。
            details: { pluginId: '@fixture/holder' },
          });
          await expect(sessionHolderFor(host, SESSION.sessionId)).resolves.toEqual({
            pluginId: '@fixture/holder',
          });
          expect(asked).toEqual([]);
          expect(
            (await log.records()).filter((record) => record.value.type === 'user.message'),
          ).toEqual([]);
        },
        { pluginCatalog: fixture.runtime.catalog, pluginContributions: fixture.runtime.registry },
      );
    } finally {
      await fixture.dispose();
    }
  });
});
