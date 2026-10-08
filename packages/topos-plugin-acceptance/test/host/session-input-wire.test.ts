/**
 * 会话输入认领（U19）穿过真实激活与真实 Host：合成插件经 bundled 加载、清单声明对账后
 * 才拿得到认领位与会话控制端口；认领后平台回显并切 running，收场后平台收回会话；
 * 别的插件在它持有期间接管不了。
 */
import { describe, expect, it, vi } from 'vitest';

import { parseToposPluginManifest } from '@topos/plugin-contract';
import {
  sessionInputContribution,
  type PluginRegistrar,
  type PluginScopeContext,
  type PluginSessionControl,
  type PluginSessionInputContext,
} from '@topos/plugin-node-api';

import { openHostPluginUserScope } from '@/plugin-data-scopes.js';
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
          claimer.setPhase(SESSION, 'idle');
          claimer.settled(SESSION);
          await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(2));
          expect(seen.at(-1)).toMatchObject({ fromQueue: true, input: { state: { order: 2 } } });
          expect(host.sessions.queueOf(SESSION.sessionId)).toEqual([]);
          claimer.setPhase(SESSION, 'idle');
          claimer.settled(SESSION);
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
});
