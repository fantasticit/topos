import { mkdir, writeFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, it } from 'vitest';
import { ToposHost } from '@/host.js';
import { approveKernelPlugin, listKernelPlugins, revokeKernelPlugin } from '@/kernel-trust.js';
import { kernelPluginRuntimeRegistrarOf, reloadKernelPlugins } from '@/kernel-plugins.js';
import { withHost } from '@/../test/support.js';

it.each(['lifecycle', 'service'])(
  '运行中批准%s插件整包延期，持久授信后下一进程正常注册',
  async (kind) => {
    await withHost(
      async (host, home) => {
        const registry = await kernelPluginRuntimeRegistrarOf(host);
        const root = path.join(home, 'plugins', 'fixture');
        await mkdir(root, { recursive: true });
        await writeFile(
          path.join(root, 'package.json'),
          JSON.stringify({
            name: 'fixture',
            version: '1.0.0',
            toposKernel: {
              entry: 'index.mjs',
              registers: {
                control: ['echo'],
                ...(kind === 'lifecycle'
                  ? { lifecycle: ['worker'] }
                  : { services: ['fixture.resource'] }),
              },
            },
          }),
        );
        const contribution =
          kind === 'lifecycle'
            ? "registry.addProcessLifecycle({id:'worker',install:()=>()=>{}});"
            : "registry.addScopedService({key:'fixture.resource',scope:'process',create:()=>({live:true})});";
        await writeFile(
          path.join(root, 'index.mjs'),
          `export function activate(registry){${contribution}registry.addControlMethod({name:'echo',run:()=>true});}`,
        );
        const listing = await listKernelPlugins(host);
        expect(listing.rejected).toEqual([]);
        const row = listing.plugins.find((one) => one.id === 'fixture')!;
        expect(await approveKernelPlugin(host, row.id, row.digest)).toMatchObject({
          loaded: false,
          restartRequired: true,
        });
        expect(registry.controlMethods.some((one) => one.pluginId === 'fixture')).toBe(false);
        await reloadKernelPlugins(host);
        expect(registry.controlMethods.some((one) => one.pluginId === 'fixture')).toBe(false);
        expect(
          (await listKernelPlugins(host)).plugins.find((one) => one.id === 'fixture'),
        ).toMatchObject({ state: 'trusted', loaded: false, restartRequired: true });
        const source = await readFile(path.join(root, 'index.mjs'), 'utf8');
        await writeFile(path.join(root, 'index.mjs'), `${source}\n// 新内容\n`);
        const changed = (await listKernelPlugins(host)).plugins.find(
          (one) => one.id === 'fixture',
        )!;
        await expect(approveKernelPlugin(host, changed.id, changed.digest)).rejects.toMatchObject({
          code: 'PLUGIN_RESTART_REQUIRED',
        });
        expect(
          (await listKernelPlugins(host)).plugins.find((one) => one.id === 'fixture')?.state,
        ).toBe('changed');
        await writeFile(path.join(root, 'index.mjs'), source);
        const restarted = new ToposHost({ home, homedir: home, env: {} });
        try {
          const next = await kernelPluginRuntimeRegistrarOf(restarted);
          expect(next.controlMethods.some((one) => one.pluginId === 'fixture')).toBe(true);
          expect(
            (await listKernelPlugins(restarted)).plugins.find((one) => one.id === 'fixture'),
          ).toMatchObject({ loaded: true });
        } finally {
          restarted.dispose();
        }
        await revokeKernelPlugin(host, 'fixture');
        expect(
          (await listKernelPlugins(host)).plugins.find((one) => one.id === 'fixture'),
        ).toMatchObject({ state: 'unknown', loaded: false });
      },
      { pluginTrust: async () => true },
    );
  },
);
