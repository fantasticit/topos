import { cp, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  bootKernelPlugins,
  activateKernelPluginDefinition,
  createAgentHomeLayout,
  createKernelPluginRegistry,
  parseKernelPluginManifest,
  surveyKernelPlugins,
  type KernelPluginRegistry,
} from '@topos/core';
import { BUILTIN_PLUGIN_MODULES } from '@/catalog';

const packagesRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

describe('官方插件独立发行合同', () => {
  it.each(BUILTIN_PLUGIN_MODULES)('$manifest.id 的磁盘声明覆盖真实注册面', async (definition) => {
    const root = path.join(packagesRoot, definition.manifest.id.replace('@topos/', 'topos-'));
    const published = parseKernelPluginManifest(
      await readFile(path.join(root, 'package.json'), 'utf8'),
    );
    expect(published.id).toBe(definition.manifest.id);
    expect(published.entry).toBe('dist/plugin-entry.js');
    for (const [key, values] of Object.entries(definition.manifest.registers)) {
      expect(published.registers[key as keyof typeof published.registers]).toEqual(values);
    }
    expect(await readFile(path.join(root, 'src/plugin-entry.ts'), 'utf8')).toContain(
      'export const activate =',
    );
    const registrar = createKernelPluginRegistry();
    try {
      await activateKernelPluginDefinition(registrar, definition, { provenance: 'builtin' });
      const actual = {
        capabilities: registrar.capabilities.map((one) => one.contribution.id),
        control: registrar.controlMethods.map((one) => one.contribution.name),
        cli: registrar.cliCommands.map((one) => one.command.name),
        lifecycle: registrar.processLifecycles.map((one) => one.contribution.id),
        services: registrar.scopedServices.map((one) => one.contribution.key),
        runtime: registrar.runtimeContexts.map((one) => one.contribution.id),
        diagnostics: registrar.diagnostics.map((one) => one.contribution.id),
        presentations: registrar.eventPresentations.map((one) => one.contribution.id),
      };
      for (const [key, values] of Object.entries(actual)) {
        expect([...(published.registers[key as keyof typeof actual] ?? [])].sort()).toEqual(
          [...values].sort(),
        );
      }
    } finally {
      registrar.dispose();
    }
  });

  it.each(BUILTIN_PLUGIN_MODULES)(
    '$manifest.id 的真实发行物经发现、授信与入口加载独立激活',
    async (definition) => {
      const packageName = definition.manifest.id.replace('@topos/', 'topos-');
      const root = path.join(packagesRoot, packageName);
      // 独立副本继承包管理器已安装的依赖；包内没有越界软链，授信闸不放宽。
      const scratch = await mkdtemp(path.join(root, '.distribution-test-'));
      const registrar = createKernelPluginRegistry();
      try {
        const layout = createAgentHomeLayout(scratch);
        {
          const installed = path.join(layout.pluginsDir, packageName);
          await mkdir(installed, { recursive: true });
          await cp(path.join(root, 'package.json'), path.join(installed, 'package.json'));
          const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')) as {
            files: string[];
          };
          for (const entry of pkg.files) {
            await cp(path.join(root, entry), path.join(installed, entry), { recursive: true });
          }
        }
        const before = await surveyKernelPlugins({ layout });
        expect(before.entries).toHaveLength(1);
        expect(before.entries.every((one) => one.verdict.kind === 'unknown')).toBe(true);
        const result = await bootKernelPlugins<KernelPluginRegistry>({
          layout,
          registry: registrar,
          registryFor: (owner) => registrar.forPlugin(owner),
          confirm: async () => true,
        });
        expect(result.outcomes).toHaveLength(1);
        expect(result.outcomes.filter((one) => !one.loaded)).toEqual([]);
        {
          const owner = definition.manifest.id;
          const declared = definition.manifest.registers;
          expect(
            registrar.capabilities
              .filter((one) => one.pluginId === owner)
              .map((one) => one.contribution.id),
          ).toEqual(declared.capabilities ?? []);
          expect(
            registrar.controlMethods
              .filter((one) => one.pluginId === owner)
              .map((one) => one.contribution.name)
              .sort(),
          ).toEqual([...(declared.control ?? [])].sort());
          expect(
            registrar.runtimeContexts
              .filter((one) => one.pluginId === owner)
              .map((one) => one.contribution.id),
          ).toEqual(declared.runtime ?? []);
          for (const entry of declared.ui ?? []) {
            const bytes = await readFile(path.join(layout.pluginsDir, packageName, entry));
            expect(bytes.byteLength).toBeGreaterThan(0);
          }
        }
        const after = await surveyKernelPlugins({ layout });
        expect(after.entries.every((one) => one.verdict.kind === 'trusted')).toBe(true);
        {
          registrar.disposePlugin(definition.manifest.id);
          expect(
            registrar.controlMethods.some((one) => one.pluginId === definition.manifest.id),
          ).toBe(false);
          expect(
            registrar.runtimeContexts.some((one) => one.pluginId === definition.manifest.id),
          ).toBe(false);
        }
      } finally {
        registrar.dispose();
        await rm(scratch, { recursive: true, force: true });
      }
    },
  );
});
