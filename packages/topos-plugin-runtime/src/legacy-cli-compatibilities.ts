import type {
  PluginCliCommandContext,
  PluginIdentity,
  PluginLegacyCliCompatibilityContribution,
} from '@topos/plugin-node-api';
import type {
  PluginLegacyCliCompatibilityDeclaration,
  ToposPluginManifest,
} from '@topos/plugin-contract';

import type {
  OwnedPluginContribution,
  PluginContributionRegistry,
} from './contribution-registry.js';

export interface LegacyCliCompatibilityDeclarationSource {
  readonly manifest: ToposPluginManifest;
}

interface OwnedDeclaration {
  readonly owner: { readonly id: string; readonly version: string };
  readonly declaration: PluginLegacyCliCompatibilityDeclaration;
}

function declarationsOf(manifest: ToposPluginManifest): readonly OwnedDeclaration[] {
  return (manifest.declares.legacyCliCompatibilities ?? []).map((declaration) => ({
    owner: { id: manifest.id, version: manifest.version },
    declaration,
  }));
}

function declarationsOverlap(left: OwnedDeclaration, right: OwnedDeclaration): boolean {
  return (
    left.declaration.command === right.declaration.command &&
    left.declaration.triggerOptions.some((option) =>
      right.declaration.triggerOptions.includes(option),
    )
  );
}

/** 在激活任何 owner 代码前预检静态 alias；冲突不得留下半条运行贡献。 */
export function assertLegacyCliCompatibilityDeclarations(
  sources: readonly LegacyCliCompatibilityDeclarationSource[],
): void {
  const declarations = sources.flatMap((source) => declarationsOf(source.manifest));
  for (const [index, left] of declarations.entries()) {
    const conflict = declarations
      .slice(index + 1)
      .find((right) => declarationsOverlap(left, right));
    if (conflict !== undefined) {
      throw new Error(
        `旧 CLI 静态声明冲突：${left.owner.id} 与 ${conflict.owner.id} 重叠认领 ${left.declaration.command}。`,
      );
    }
  }
}

function contributionOf(record: OwnedPluginContribution): PluginLegacyCliCompatibilityContribution {
  const value = record.value;
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new TypeError(`旧 CLI 兼容贡献 ${record.id} 必须是对象。`);
  }
  const contribution = value as Partial<PluginLegacyCliCompatibilityContribution>;
  if (typeof contribution.claim !== 'function' || typeof contribution.execute !== 'function') {
    throw new TypeError(`旧 CLI 兼容贡献 ${record.id} 必须提供 claim() 与 execute()。`);
  }
  return contribution as PluginLegacyCliCompatibilityContribution;
}

function explicitlyTriggered(
  argv: readonly string[],
  declaration: PluginLegacyCliCompatibilityDeclaration,
): boolean {
  const delimiter = argv.indexOf('--');
  const options = argv.slice(1, delimiter < 0 ? undefined : delimiter);
  return (
    argv[0] === declaration.command &&
    options.some((argument) => declaration.triggerOptions.includes(argument))
  );
}

function expired(removeIn: string, platformVersion: string): boolean {
  const tuple = (version: string) => version.split('.').map((part) => Number.parseInt(part, 10));
  const left = tuple(platformVersion);
  const right = tuple(removeIn);
  for (const index of [0, 1, 2]) {
    if ((left[index] ?? 0) !== (right[index] ?? 0)) {
      return (left[index] ?? 0) > (right[index] ?? 0);
    }
  }
  return true;
}

function activeContributionOf(
  registry: PluginContributionRegistry,
  owned: OwnedDeclaration,
): OwnedPluginContribution | undefined {
  const matches = registry
    .list('legacy-cli-compatibility')
    .filter(
      (record) =>
        record.id === owned.declaration.id &&
        record.plugin.id === owned.owner.id &&
        record.plugin.version === owned.owner.version &&
        registry.generationState(record.plugin) === 'active',
    );
  if (matches.length > 1) {
    throw new Error(`旧 CLI 兼容所有者 ${owned.owner.id} 存在多个活跃 generation。`);
  }
  return matches[0];
}

function assertInvocationCurrent(
  registry: PluginContributionRegistry,
  record: OwnedPluginContribution,
): void {
  const current =
    registry.generationState(record.plugin) === 'active' &&
    registry
      .activePlugins()
      .some(
        (plugin) =>
          plugin.id === record.plugin.id &&
          plugin.version === record.plugin.version &&
          plugin.generation === record.plugin.generation,
      ) &&
    registry
      .list('legacy-cli-compatibility')
      .some(
        (candidate) =>
          candidate.plugin.id === record.plugin.id &&
          candidate.plugin.version === record.plugin.version &&
          candidate.plugin.generation === record.plugin.generation &&
          candidate.id === record.id &&
          candidate.value === record.value,
      );
  if (!current) {
    throw new Error(`旧 CLI 兼容所有者 ${record.plugin.id} 的 generation 已失效或换代。`);
  }
}

async function executeCurrent(
  registry: PluginContributionRegistry,
  record: OwnedPluginContribution,
  invocation: PluginCliCommandContext,
): Promise<number> {
  assertInvocationCurrent(registry, record);
  const result = await contributionOf(record).execute(invocation);
  assertInvocationCurrent(registry, record);
  return result;
}

/** 静态 alias 先占位；动态 claim 只调用唯一精确 active owner 的正常运行贡献。 */
export async function dispatchLegacyPluginCliCompatibility(
  argv: readonly string[],
  registry: PluginContributionRegistry | undefined,
  context: Omit<PluginCliCommandContext, 'argv'> & { readonly argv?: readonly string[] },
  platformVersion = '0.0.0',
  contextForOwner: (
    owner: PluginIdentity,
  ) => Partial<Omit<PluginCliCommandContext, 'argv'>> = () => ({}),
): Promise<number | undefined> {
  if (registry === undefined) {
    return undefined;
  }
  const declarations = registry
    .manifests()
    .flatMap(declarationsOf)
    .filter(
      ({ declaration }) =>
        declaration.command === argv[0] && !expired(declaration.removeIn, platformVersion),
    );
  const explicit = declarations.filter(({ declaration }) => explicitlyTriggered(argv, declaration));
  if (explicit.length > 1) {
    throw new Error('多个插件同时认领同一个旧 CLI 调用。');
  }
  if (explicit.length === 1) {
    const record = activeContributionOf(registry, explicit[0]!);
    if (record === undefined) {
      context.io.err('该旧命令入口的所有者当前不可用。请启用对应插件后重试。');
      return 2;
    }
    const invocation = { ...context, ...contextForOwner(record.plugin), argv: argv.slice(1) };
    return executeCurrent(registry, record, invocation);
  }
  const active = declarations.flatMap((owned) => {
    const record = activeContributionOf(registry, owned);
    return record === undefined ? [] : [record];
  });
  if (active.length > 1) {
    throw new Error('多个插件同时可能认领同一个旧 CLI 调用。');
  }
  const record = active[0];
  if (record === undefined) {
    return undefined;
  }
  const invocation = { ...context, ...contextForOwner(record.plugin), argv: argv.slice(1) };
  assertInvocationCurrent(registry, record);
  const claimed = await contributionOf(record).claim(invocation);
  assertInvocationCurrent(registry, record);
  return claimed ? executeCurrent(registry, record, invocation) : undefined;
}
