/**
 * **召唤目录贡献的平台判定**（G4，硬切 C6-3）：并目录、问解释、判可用。
 *
 * 平台只认插件 id 作 `provider`；条目由提供方自己给，平台按形状校验后原样转交，并把
 * `provider` 改写成贡献者的插件 id（自报一律覆盖）。只问**正在运行**（当前一代 active、且在
 * 启用集合里）的提供方：停用、排空或加载失败的插件给出的引用一律召唤不了。
 */
import type { WorkspaceContext } from '@topos/core';
import { SUMMON_SHAPES, type SummonRef } from '@topos/core/protocol';
import type {
  PluginExtensionSlotAccess,
  PluginSummonCommitOptions,
  PluginSummonListing,
  PluginSummonProviderContext,
  PluginSummonProviderContribution,
  PluginSummonResolution,
} from '@topos/plugin-node-api';

import type {
  OwnedPluginContribution,
  PluginContributionRegistry,
} from './contribution-registry.js';
import { invokeGuardedPluginContribution } from './generation-invocation-guards.js';

/** 提供方交回的条目不合形状（缺标识、形状不在闭集、同一目录里标识重复）。 */
export class InvalidSummonListingError extends Error {
  readonly code = 'PLUGIN_SUMMON_LISTING_INVALID';

  constructor(pluginId: string, detail: string) {
    super(`插件 ${pluginId} 的召唤目录条目无效：${detail}`);
    this.name = 'InvalidSummonListingError';
  }
}

/** 并进目录的一条：平台填好的 `provider` 加提供方原样的字段。 */
export type PluginSummonable = PluginSummonListing & { readonly provider: string };

interface ProviderEntry {
  readonly record: OwnedPluginContribution;
  readonly contribution: PluginSummonProviderContribution;
}

function contributionOf(value: unknown): PluginSummonProviderContribution | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const candidate = value as Partial<PluginSummonProviderContribution>;
  return typeof candidate.list === 'function' && typeof candidate.resolve === 'function'
    ? (value as PluginSummonProviderContribution)
    : undefined;
}

function activeProviders(
  registry: PluginContributionRegistry | undefined,
  enabledPluginIds: ReadonlySet<string> | undefined,
): readonly ProviderEntry[] {
  return (registry?.list('summon-provider') ?? []).flatMap((record) => {
    if (enabledPluginIds !== undefined && !enabledPluginIds.has(record.plugin.id)) {
      return [];
    }
    if (registry?.generationState(record.plugin) !== 'active') {
      return [];
    }
    const contribution = contributionOf(record.value);
    return contribution === undefined ? [] : [{ record, contribution }];
  });
}

function validListing(pluginId: string, raw: unknown): PluginSummonListing {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new InvalidSummonListingError(pluginId, '条目不是对象');
  }
  const listing = raw as Partial<PluginSummonListing>;
  if (typeof listing.id !== 'string' || listing.id.trim() === '') {
    throw new InvalidSummonListingError(pluginId, '缺少标识');
  }
  if (!(SUMMON_SHAPES as readonly unknown[]).includes(listing.shape)) {
    throw new InvalidSummonListingError(pluginId, `条目 ${listing.id} 的形状不在闭集内`);
  }
  if (typeof listing.lead !== 'string') {
    throw new InvalidSummonListingError(pluginId, `条目 ${listing.id} 缺少说话的那一位`);
  }
  return listing as PluginSummonListing;
}

/** 并目录：每个在运行的提供方各列一遍，`provider` 由平台填写。 */
export async function listPluginSummonables(
  registry: PluginContributionRegistry | undefined,
  context: PluginSummonProviderContext,
  enabledPluginIds?: ReadonlySet<string>,
): Promise<readonly PluginSummonable[]> {
  const out: PluginSummonable[] = [];
  for (const { record, contribution } of activeProviders(registry, enabledPluginIds)) {
    const pluginId = record.plugin.id;
    const listed = await invokeGuardedPluginContribution(registry, record, () =>
      contribution.list(context),
    );
    const seen = new Set<string>();
    for (const raw of Array.isArray(listed) ? listed : []) {
      const listing = validListing(pluginId, raw);
      if (seen.has(listing.id)) {
        throw new InvalidSummonListingError(pluginId, `标识 ${listing.id} 重复`);
      }
      seen.add(listing.id);
      out.push(Object.freeze({ ...listing, provider: pluginId }));
    }
  }
  return Object.freeze(out);
}

export type PluginSummonLookup =
  | { readonly status: 'resolved'; readonly resolution: PluginSummonResolution }
  /** 提供方在运行，但它的目录里没有这个 id。 */
  | { readonly status: 'not-found' }
  /** 引用的提供方不在运行（停用、未装、加载失败）。 */
  | { readonly status: 'unavailable' };

function providerFor(
  registry: PluginContributionRegistry | undefined,
  provider: string,
  enabledPluginIds: ReadonlySet<string> | undefined,
): ProviderEntry | undefined {
  return activeProviders(registry, enabledPluginIds).find(
    (entry) => entry.record.plugin.id === provider,
  );
}

/**
 * 这个提供方此刻是否在运行（当前一代 active、且在启用集合里）。与召唤、装配判「提供方不在运行」
 * 同一个判据：停用、排空、加载失败、未装一律算不在运行。
 */
export function pluginSummonProviderRunning(
  registry: PluginContributionRegistry | undefined,
  provider: string,
  enabledPluginIds?: ReadonlySet<string>,
): boolean {
  return providerFor(registry, provider, enabledPluginIds) !== undefined;
}

/** 问引用的提供方：这一位在不在、换成谁的人格。只问 `provider` 指名的那一个插件。 */
export async function resolvePluginSummon(
  registry: PluginContributionRegistry | undefined,
  ref: SummonRef,
  context: PluginSummonProviderContext,
  enabledPluginIds?: ReadonlySet<string>,
): Promise<PluginSummonLookup> {
  const entry = providerFor(registry, ref.provider, enabledPluginIds);
  if (entry === undefined) {
    return { status: 'unavailable' };
  }
  const resolution = await invokeGuardedPluginContribution(registry, entry.record, () =>
    entry.contribution.resolve(context, ref.id),
  );
  return resolution === undefined || resolution === null
    ? { status: 'not-found' }
    : { status: 'resolved', resolution: Object.freeze({ ...resolution }) };
}

/** 删除一条：只交给引用的提供方；提供方不在运行或不支持删除即 `false`。 */
export async function removePluginSummonable(
  registry: PluginContributionRegistry | undefined,
  ref: SummonRef,
  context: PluginSummonProviderContext,
  enabledPluginIds?: ReadonlySet<string>,
): Promise<boolean> {
  const entry = providerFor(registry, ref.provider, enabledPluginIds);
  const remove = entry?.contribution.remove;
  if (entry === undefined || remove === undefined) {
    return false;
  }
  return (
    (await invokeGuardedPluginContribution(registry, entry.record, () =>
      remove.call(entry.contribution, context, ref.id),
    )) === true
  );
}

/** 是否有在运行的提供方声明能让带名单的专家包协同工作（`packageGroups`）。 */
export function pluginPackageGroupsAvailable(
  registry: PluginContributionRegistry | undefined,
  enabledPluginIds?: ReadonlySet<string>,
): boolean {
  return activeProviders(registry, enabledPluginIds).some(
    (entry) => entry.contribution.packageGroups === true,
  );
}

/** 提供方没有恰好落定一次改选（没调 `commit`，或调了两次）。 */
export class SummonTransitionCommitError extends Error {
  readonly code = 'PLUGIN_SUMMON_TRANSITION_INVALID';

  constructor(pluginId: string, detail: string) {
    super(`插件 ${pluginId} 没有正确落定这次召唤改选：${detail}`);
    this.name = 'SummonTransitionCommitError';
  }
}

/** 一次召唤改选：这条会话从谁换成谁。 */
export interface PluginSummonChange {
  readonly workspace: WorkspaceContext;
  readonly sessionId: string;
  readonly previous?: SummonRef | undefined;
  readonly next?: SummonRef | undefined;
  readonly slots: PluginExtensionSlotAccess;
}

function idFor(ref: SummonRef | undefined, provider: string): string | undefined {
  return ref?.provider === provider ? ref.id : undefined;
}

/** 平台落定时拿到的事实：改选后那一位由哪些插件代管（已校验、去重）。 */
export interface PluginSummonCommitOutcome {
  readonly delegates: readonly string[];
}

/** 代管方至多这么多个：一条会话交给几处执行就是几处，不是一份名单。 */
const MAX_SUMMON_DELEGATES = 8;

/** 代管方必须正在运行、并实现了会话收回（`session-input` 的 `release`），否则平台收不回它。 */
function sessionReleaserRunning(
  registry: PluginContributionRegistry | undefined,
  pluginId: string,
  enabledPluginIds: ReadonlySet<string> | undefined,
): boolean {
  return (registry?.list('session-input') ?? []).some((record) => {
    if (record.plugin.id !== pluginId) {
      return false;
    }
    if (enabledPluginIds !== undefined && !enabledPluginIds.has(pluginId)) {
      return false;
    }
    const value = record.value as { release?: unknown } | null;
    return (
      registry?.generationState(record.plugin) === 'active' &&
      typeof value === 'object' &&
      value !== null &&
      typeof value.release === 'function'
    );
  });
}

function validDelegates(
  registry: PluginContributionRegistry | undefined,
  pluginId: string,
  options: PluginSummonCommitOptions | undefined,
  enabledPluginIds: ReadonlySet<string> | undefined,
): readonly string[] {
  const raw: unknown = options?.delegates;
  if (raw === undefined) {
    return [];
  }
  if (!Array.isArray(raw) || raw.some((one) => typeof one !== 'string' || one === '')) {
    throw new SummonTransitionCommitError(pluginId, '代管方必须是插件标识的列表');
  }
  const unique = [...new Set(raw as string[])];
  if (unique.length > MAX_SUMMON_DELEGATES) {
    throw new SummonTransitionCommitError(pluginId, '代管方过多');
  }
  const missing = unique.filter((one) => !sessionReleaserRunning(registry, one, enabledPluginIds));
  if (missing.length > 0) {
    throw new SummonTransitionCommitError(
      pluginId,
      `代管方 ${missing.join(' / ')} 不在运行或不能被平台收回`,
    );
  }
  return Object.freeze(unique);
}

/** 包一层「恰好一次」：第二次调用即抛，返回后核对调没调过。 */
function onceCommit(
  pluginId: string,
  commit: (options?: PluginSummonCommitOptions) => Promise<void>,
) {
  let called = false;
  return {
    commit: async (options?: PluginSummonCommitOptions) => {
      if (called) {
        throw new SummonTransitionCommitError(pluginId, '落定了两次');
      }
      called = true;
      await commit(options);
    },
    assertCalled() {
      if (!called) {
        throw new SummonTransitionCommitError(pluginId, '没有落定');
      }
    },
  };
}

/**
 * 让改选前后涉及的提供方各自接管或收回这条会话，最后由 `commit` 落定（恰好一次）。
 *
 * 只问**在运行**且实现了 `transition` 的提供方：前一位的提供方在外层（先收回）、后一位的在
 * 内层（再接管）；同一提供方只问一次。谁都不问时平台直接落定。提供方抛错原样上抛。
 *
 * 代管方只认**改选后那一位的提供方**交的（`commit({ delegates })`）：前一位的提供方说不出
 * 后一位由谁代管。
 */
export async function transitionPluginSummon(
  registry: PluginContributionRegistry | undefined,
  change: PluginSummonChange,
  commit: (outcome: PluginSummonCommitOutcome) => Promise<void>,
  enabledPluginIds?: ReadonlySet<string>,
): Promise<void> {
  const providers = [change.previous?.provider, change.next?.provider].flatMap(
    (provider, index, all) => {
      if (provider === undefined || all.indexOf(provider) !== index) {
        return [];
      }
      const entry = providerFor(registry, provider, enabledPluginIds);
      return entry?.contribution.transition === undefined ? [] : [entry];
    },
  );
  const nextProvider = change.next?.provider;
  const chain = providers.reduceRight<(options?: PluginSummonCommitOptions) => Promise<void>>(
    (inner, entry) => {
      const pluginId = entry.record.plugin.id;
      return async () => {
        const guard = onceCommit(pluginId, (options) =>
          inner(pluginId === nextProvider && inner === platformCommit ? options : undefined),
        );
        await invokeGuardedPluginContribution(registry, entry.record, () =>
          entry.contribution.transition!({
            workspace: change.workspace,
            sessionId: change.sessionId,
            previous: idFor(change.previous, pluginId),
            next: idFor(change.next, pluginId),
            slots: change.slots,
            commit: guard.commit,
          }),
        );
        guard.assertCalled();
      };
    },
    platformCommit,
  );
  async function platformCommit(options?: PluginSummonCommitOptions): Promise<void> {
    const delegates =
      nextProvider === undefined
        ? []
        : validDelegates(registry, nextProvider, options, enabledPluginIds);
    await commit({ delegates });
  }
  await chain();
}
