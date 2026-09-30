import type { PluginIdentity } from '@topos/plugin-node-api';

export interface OwnedPluginContribution {
  readonly plugin: PluginIdentity;
  readonly kind: string;
  readonly id: string;
  readonly value: unknown;
}

export interface PluginContributionRegistry {
  register(plugin: PluginIdentity, kind: string, id: string, value: unknown): () => void;
  list(kind?: string): readonly OwnedPluginContribution[];
}

function contributionKey(plugin: PluginIdentity, kind: string, id: string): string {
  return `${plugin.id}\0${plugin.generation}\0${kind}\0${id}`;
}

export function createPluginContributionRegistry(): PluginContributionRegistry {
  const records = new Map<string, OwnedPluginContribution>();
  return Object.freeze({
    register(plugin: PluginIdentity, kind: string, id: string, value: unknown) {
      const key = contributionKey(plugin, kind, id);
      if (records.has(key)) {
        throw new Error(`插件 ${plugin.id} 重复注册贡献 ${kind}:${id}。`);
      }
      records.set(key, Object.freeze({ plugin, kind, id, value }));
      let revoked = false;
      return () => {
        if (revoked) {
          return;
        }
        revoked = true;
        records.delete(key);
      };
    },
    list(kind?: string) {
      return Object.freeze(
        [...records.values()]
          .filter((record) => kind === undefined || record.kind === kind)
          .sort((left, right) => {
            const owner = left.plugin.id.localeCompare(right.plugin.id);
            return owner === 0 ? left.id.localeCompare(right.id) : owner;
          }),
      );
    },
  });
}
