import type { PluginExpertPackageMigrationContribution } from '@topos/plugin-node-api';
import type { ToposPluginManifest } from '@topos/plugin-contract';

import type { PluginContributionRegistry } from './contribution-registry.js';
import { pluginProtocolIncompatibility } from './protocol-negotiation.js';

export interface StaticExpertPackageMigrationSource {
  readonly manifest: ToposPluginManifest;
  loadExpertPackageMigration?(entry: string): Promise<PluginExpertPackageMigrationContribution>;
}

/**
 * 静态兼容入口由 manifest 发现，不调用插件的行为 `activate()`；能力停用时仍然注册。
 */
export function registerStaticExpertPackageMigrations(
  registry: PluginContributionRegistry,
  sources: readonly StaticExpertPackageMigrationSource[],
): () => void {
  const revokes = sources.flatMap((source) =>
    (pluginProtocolIncompatibility(source.manifest) === undefined
      ? (source.manifest.declares.expertPackageMigrations ?? [])
      : []
    ).map((declaration) => {
      const identity = { id: source.manifest.id, version: source.manifest.version, generation: 0 };
      return registry.register(identity, 'expert-package-migration', declaration.id, {
        async migrate(manifestSource: string, text: string): Promise<string> {
          if (source.loadExpertPackageMigration === undefined) {
            throw new TypeError(`插件 ${source.manifest.id} 没有专家包兼容入口加载器。`);
          }
          const migration = await source.loadExpertPackageMigration(declaration.entry);
          return migration.migrate(manifestSource, text);
        },
      } satisfies PluginExpertPackageMigrationContribution);
    }),
  );
  return () => {
    for (const revoke of [...revokes].reverse()) {
      revoke();
    }
  };
}

function migrationOf(value: unknown): PluginExpertPackageMigrationContribution | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined;
  }
  const migration = value as PluginExpertPackageMigrationContribution;
  return typeof migration.migrate === 'function' ? migration : undefined;
}

/** 在 core 的闭集解析前执行插件自有的旧清单迁移。 */
export async function materializeExpertPackageManifest(
  registry: PluginContributionRegistry | undefined,
  input: { readonly source: string; readonly text: string },
): Promise<string> {
  let text = input.text;
  for (const record of registry?.list('expert-package-migration') ?? []) {
    const migration = migrationOf(record.value);
    if (migration === undefined) {
      continue;
    }
    const migrated = await migration.migrate(input.source, text);
    if (typeof migrated !== 'string') {
      throw new TypeError(`专家包迁移 ${record.plugin.id}/${record.id} 必须返回字符串。`);
    }
    text = migrated;
  }
  return text;
}
