import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import type {
  PluginRegistrar,
  RegistrationHandle,
  ToposPluginModule,
} from '@topos/plugin-node-api';
import { parseToposPluginManifest, type ToposPluginManifest } from '@topos/plugin-contract';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';

function manifestOf(pluginId: string): ToposPluginManifest | undefined {
  const directory = pluginId.replace('@topos/', 'topos-');
  const packageFile = path.resolve(import.meta.dirname, '../..', directory, 'package.json');
  return existsSync(packageFile)
    ? parseToposPluginManifest(readFileSync(packageFile, 'utf8'))
    : undefined;
}

/** 用真实插件入口与 manifest 声明填充贡献表。 */
export async function contributionsOf(
  plugins: readonly { readonly id: string; readonly module: ToposPluginModule }[],
) {
  const registry = createPluginContributionRegistry();
  for (const [index, entry] of plugins.entries()) {
    const manifest = manifestOf(entry.id);
    const identity = { id: entry.id, version: manifest?.version ?? '0.0.1', generation: index + 1 };
    if (manifest !== undefined) {
      registry.beginActivation(identity, manifest);
    }
    const scope = { kind: 'process' as const, id: identity.id, epoch: 1 };
    const registrar: PluginRegistrar = {
      plugin: identity,
      manifest: manifest ?? ({} as never),
      register(kind, id, value): RegistrationHandle {
        const declaration =
          kind === 'tool' ? manifest?.declares.tools.find((tool) => tool.id === id) : undefined;
        const revoke = registry.register(identity, kind, id, value, declaration);
        return { plugin: identity, scope, contributionKind: kind, contributionId: id, revoke };
      },
    };
    await entry.module.activate(registrar);
    if (manifest !== undefined) {
      await registry.completeActivation(identity);
    }
  }
  return registry;
}
