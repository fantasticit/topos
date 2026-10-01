import type {
  PluginRegistrar,
  RegistrationHandle,
  ToposPluginModule,
} from '@topos/plugin-node-api';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';

/** 用真实插件入口填充贡献表；manifest 声明校验由 acceptance 纵切负责。 */
export async function contributionsOf(
  plugins: readonly { readonly id: string; readonly module: ToposPluginModule }[],
) {
  const registry = createPluginContributionRegistry();
  for (const [index, entry] of plugins.entries()) {
    const identity = { id: entry.id, version: '0.0.1', generation: index + 1 };
    const scope = { kind: 'process' as const, id: identity.id, epoch: 1 };
    const registrar: PluginRegistrar = {
      plugin: identity,
      manifest: {} as never,
      register(kind, id, value): RegistrationHandle {
        const revoke = registry.register(identity, kind, id, value);
        return { plugin: identity, scope, contributionKind: kind, contributionId: id, revoke };
      },
    };
    await entry.module.activate(registrar);
  }
  return registry;
}
