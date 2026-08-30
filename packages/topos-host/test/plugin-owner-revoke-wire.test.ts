import { expect, it, vi } from 'vitest';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { dispatchControl } from '@/control.js';
import {
  registerBuiltinKernelPlugins,
  kernelPluginRuntimeRegistrarOf,
  revokeKernelPluginContributions,
} from '@/kernel-plugins.js';
import { openHostPluginScope } from '@/plugin-scopes.js';
import { createHostPluginRuntime, provideHostPluginRuntime } from '@/plugin-runtime.js';
import { withHost } from '@/../test/support.js';

vi.mock('@topos/builtin-plugins', () => ({ BUILTIN_PLUGIN_MODULES: [] }));

it('真实 host 撤销同时摘 RPC、释放已安装服务与 process worker', async () => {
  await withHost(async (host) => {
    const closed: string[] = [];
    await registerBuiltinKernelPlugins(host, [
      {
        manifest: {
          id: '@topos/revocable',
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
          registry.addControlMethod({ name: 'echo', run: () => 1 });
          registry.addScopedService({
            key: 'revocable.state',
            scope: 'process',
            create: () => 1,
            dispose: () => {
              closed.push('scope');
            },
          });
          registry.addProcessLifecycle({
            id: 'worker',
            install: () => () => {
              closed.push('worker');
            },
          });
        },
      },
    ]);
    const scope = await openHostPluginScope(host, host.process);
    const registrar = await kernelPluginRuntimeRegistrarOf(host);
    const runtime = createHostPluginRuntime({ process: host.process, adapters: {}, registrar });
    const off = provideHostPluginRuntime(host, runtime);
    const installed = await runtime.installProcesses();
    expect(await scope.resolve('revocable.state')).toBe(1);
    await revokeKernelPluginContributions(host, '@topos/revocable', async () => undefined);
    expect(closed).toEqual(['scope', 'worker']);
    await expect(scope.resolve('revocable.state')).rejects.toThrow();
    await expect(runtime.dispatchControl('@topos/revocable.echo', {})).rejects.toThrow();
    await installed.dispose();
    off();
    await host.disposeAsync();
    expect(closed).toEqual(['scope', 'worker']);
  });
});

it.each(['revoke', 'remove'])(
  '磁盘插件真实信任%s控制面等待 worker 与服务释放',
  async (operation) => {
    await withHost(
      async (host) => {
        const registrar = await kernelPluginRuntimeRegistrarOf(host);
        const scope = await openHostPluginScope(host, host.process);
        const state = await scope.resolve<{ worker: boolean; resource: boolean; closes: number }>(
          'fixture.resource',
        );
        const runtime = createHostPluginRuntime({ process: host.process, adapters: {}, registrar });
        const off = provideHostPluginRuntime(host, runtime);
        const installed = await runtime.installProcesses();
        expect(state).toMatchObject({ worker: true, resource: true, closes: 0 });
        const response = await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 1,
          method: `plugin.kernel.${operation}`,
          params: { id: 'fixture' },
        });
        expect(response).toHaveProperty('result');
        expect(state).toEqual({ worker: false, resource: false, closes: 2 });
        await expect(scope.resolve('fixture.resource')).rejects.toThrow();
        await expect(runtime.dispatchControl('fixture.echo', {})).rejects.toThrow();
        await installed.dispose();
        off();
        await host.disposeAsync();
        expect(state.closes).toBe(2);
      },
      {
        pluginTrust: async () => true,
        onPluginNotice: () => undefined,
        seed: async (home) => {
          const root = path.join(home, 'plugins', 'fixture');
          await mkdir(root, { recursive: true });
          await writeFile(
            path.join(root, 'package.json'),
            JSON.stringify({
              name: 'fixture',
              version: '1',
              toposKernel: {
                entry: 'index.mjs',
                registers: {
                  control: ['echo'],
                  services: ['fixture.resource'],
                  lifecycle: ['worker'],
                },
              },
            }),
          );
          await writeFile(
            path.join(root, 'index.mjs'),
            `const state={worker:false,resource:false,closes:0};
export function activate(registry){
 registry.addControlMethod({name:'echo',run:()=>state});
 registry.addScopedService({key:'fixture.resource',scope:'process',create:()=>{state.resource=true;return state;},dispose:async()=>{await Promise.resolve();state.resource=false;state.closes++;}});
 registry.addProcessLifecycle({id:'worker',install:()=>{state.worker=true;return async()=>{await Promise.resolve();state.worker=false;state.closes++;};}});
}`,
          );
        },
      },
    );
  },
);
