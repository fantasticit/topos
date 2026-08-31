import { describe, expect, it } from 'vitest';
import type { ModelTransport } from '@topos/core';
import { themesRoot } from '@topos/plugin-app-theme';
import { registerBuiltinKernelPlugins, kernelPluginCapabilitiesOf } from '@/kernel-plugins.js';
import { openHostPluginScope } from '@/plugin-scopes.js';
import { openWorkspace, provisionModel, withHost } from '@/../test/support.js';

describe('插件四层生命周期真实运行', () => {
  it('故障插件与能力依赖者被隔离，工作区仍可打开并使用健康服务', async () => {
    await withHost(async (host) => {
      await registerBuiltinKernelPlugins(
        host,
        ['broken', 'dependent', 'healthy'].map((id) => ({
          manifest: {
            id: `@topos/${id}`,
            version: '1',
            entry: 'index.js',
            registers: {
              tools: [],
              events: [],
              interceptors: [],
              experts: [],
              ui: [],
              prompts: [],
              commands: [],
              capabilities: [id],
            },
          },
          activate(registry) {
            registry.addCapability({ id, requires: id === 'dependent' ? ['broken'] : [] });
            registry.addScopedService({
              key: `${id}.state`,
              scope: 'process',
              create: () => {
                if (id === 'broken') {
                  throw new Error('fixture failure');
                }
                return id;
              },
            });
          },
        })),
      );
      await openWorkspace(host);
      const scope = await openHostPluginScope(host, host.process);
      expect(await scope.resolve('healthy.state')).toBe('healthy');
      const capabilities = kernelPluginCapabilitiesOf(host).map((one) => one.contribution.id);
      expect(capabilities).toContain('healthy');
      expect(capabilities).not.toContain('broken');
      expect(capabilities).not.toContain('dependent');
      await host.disposeAsync();
    });
  });
  it('运行只释放run，两轮共享session，归档再释放session', async () => {
    const started: string[] = [];
    const stopped: string[] = [];
    let runtimeRoots: readonly string[] | undefined;
    const transport: ModelTransport = {
      id: 'fixture',
      async *stream() {
        yield { type: 'message_start', messageId: 'm1' };
        yield { type: 'text_delta', text: '完成' };
        yield { type: 'stop', reason: 'end_turn' };
      },
    };
    await withHost(
      async (host) => {
        await registerBuiltinKernelPlugins(host, [
          {
            manifest: {
              id: '@topos/fixture',
              version: '1',
              entry: 'index.js',
              registers: {
                tools: [],
                events: [],
                interceptors: [],
                experts: [],
                ui: [],
                prompts: [],
                commands: [],
              },
            },
            activate(registry) {
              for (const scope of ['process', 'workspace', 'session', 'run'] as const) {
                registry.addScopedService({
                  key: `fixture.${scope}`,
                  scope,
                  create: () => {
                    started.push(scope);
                    return scope;
                  },
                  dispose: async (value) => {
                    await Promise.resolve();
                    stopped.push(String(value));
                  },
                });
              }
              registry.addRuntimeContext({
                id: 'cleanup',
                contribute({ services }) {
                  services.onDispose?.(async () => {
                    await Promise.resolve();
                    stopped.push('callback');
                  });
                  return {
                    agentExtensions: [
                      ({ config }) => {
                        runtimeRoots = config.runtimeWritableRoots;
                        return {};
                      },
                    ],
                  };
                },
              });
            },
          },
        ]);
        await provisionModel(host);
        await openWorkspace(host);
        await host.createSession('scoped', 'w1');
        const finished = new Promise<void>((resolve) => {
          const off = host.onEnvelope((envelope) => {
            if (envelope.type === 'status' && envelope.phase === 'idle') {
              off();
              resolve();
            }
          });
        });
        await host.submit('scoped', '执行', 'workspace-write');
        await finished;
        expect(runtimeRoots).toContain(themesRoot(host.process.home));
        expect(started).toEqual(['process', 'workspace', 'session', 'run']);
        expect(stopped).toEqual(['callback', 'run']);
        const secondFinished = new Promise<void>((resolve) => {
          const off = host.onEnvelope((envelope) => {
            if (envelope.type === 'status' && envelope.phase === 'idle') {
              off();
              resolve();
            }
          });
        });
        await host.submit('scoped', '继续', 'workspace-write');
        await secondFinished;
        expect(started).toEqual(['process', 'workspace', 'session', 'run', 'run']);
        expect(stopped).toEqual(['callback', 'run', 'callback', 'run']);
        await host.archiveSession('scoped');
        expect(stopped).toEqual(['callback', 'run', 'callback', 'run', 'session']);
        await host.disposeAsync();
        expect(stopped).toEqual([
          'callback',
          'run',
          'callback',
          'run',
          'session',
          'workspace',
          'process',
        ]);
      },
      { transport },
    );
  });
});
