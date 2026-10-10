/**
 * **召唤目录与召唤闸**（开放召唤引用，硬切 C6-3 / G4，design §23）。
 *
 * 「这一段带着谁」这个状态住在 `session-summon.ts`，装配住在 `run-wiring.ts`。本文件只回答
 * 三件通用的事：
 *
 *  1. **目录里有谁**：本机装着的专家包（平台自己认识的唯一来源，`provider: expert-package`）
 *     加上各插件召唤目录贡献（`summonProviders`）列出的条目；按形状分成「一位」与「一组」两栏。
 *  2. **召唤得动吗**：引用的提供方不在运行即拒（停用、未装、加载失败都一样）；带名单的专家包
 *     要有在运行的提供方声明能让它协同工作（`packageGroups`），否则拒。
 *  3. **换成谁的人格**：包取主理人；插件条目问提供方。
 *
 * 平台**不认识任何提供方**：不解析条目标识、不读插件自己的目录、不按插件 id 分支。
 */
import path from 'node:path';

import {
  expertPackageShapeOf,
  openSessionLog,
  sessionHolderOf,
  type AgentDefinition,
  type LoadedExpertPackage,
  type WorkspaceContext,
} from '@topos/core';
import {
  EXPERT_PACKAGE_SUMMON_PROVIDER,
  type SummonRef,
  type SummonShape,
} from '@topos/core/protocol';
import {
  createPluginExtensionSlotAccess,
  listPluginSummonables,
  materializeExpertPackageProjection,
  pluginPackageGroupsAvailable,
  removePluginSummonable,
  resolvePluginSummon,
  transitionPluginSummon,
} from '@topos/plugin-runtime';

import { capabilityBlocksOf, capabilityEnabledSet } from './host-capabilities.js';
import { readDisabledCapabilities } from './capability-state.js';
import { pluginIdsForEnabledCapabilities } from './enabled-plugin-set.js';
import { HostError } from './errors.js';
import type { ToposHost } from './host.js';
import { pluginCatalogOf } from './plugin-catalog-rpc.js';
import { hostExpertPackagesOf } from './host-expert-packages.js';
import { readSessionSummonState, writeSessionSummon } from './session-summon.js';
import { recordSummon } from './summon-log.js';

const localSummonTransitions = new WeakMap<object, Map<string, Promise<void>>>();

/**
 * 一条可召唤项。**界面拿它画卡片**。平台填 `provider` / `id` / `shape` / `lead` 与包的展示面，
 * 其余字段（名单、可删、头像所在工作区……）由提供方或专家包的插件投影原样转交。
 */
export interface SummonListing {
  readonly [field: string]: unknown;
  readonly provider: string;
  readonly id: string;
  readonly shape: SummonShape;
  /** 被召唤之后说话的那一位。 */
  readonly lead: string;
}

export interface SummonCatalog {
  /** 一位。 */
  readonly experts: readonly SummonListing[];
  /** 一组（带名单）。 */
  readonly groups: readonly SummonListing[];
}

async function enabledPluginIdsOf(host: ToposHost): Promise<ReadonlySet<string>> {
  const enabled = capabilityEnabledSet({
    blocks: capabilityBlocksOf(host),
    env: host.env,
    disabled: await readDisabledCapabilities(host.process.docs),
  });
  return pluginIdsForEnabledCapabilities(host, enabled);
}

/**
 * 包的展示面。**两套描述不混**：模型面那句（`description`）回退到主理人，界面那句
 * （`displayDescription`）回退到模型面那句；缺席即缺席，不编。
 */
function packageListingBase(pkg: LoadedExpertPackage): SummonListing {
  const { manifest, roster } = pkg;
  const description = manifest.description ?? roster.lead.description;
  const displayDescription = manifest.displayDescription ?? description;
  return {
    provider: EXPERT_PACKAGE_SUMMON_PROVIDER,
    id: manifest.id,
    shape: expertPackageShapeOf(manifest),
    lead: roster.lead.name,
    tags: Object.freeze([...(manifest.tags ?? [])]),
    quickPrompts: Object.freeze([...(manifest.quickPrompts ?? [])]),
    ...(description === undefined ? {} : { description }),
    ...(displayDescription === undefined ? {} : { displayDescription }),
    ...(manifest.displayName === undefined ? {} : { displayName: manifest.displayName }),
    ...(manifest.profession === undefined ? {} : { profession: manifest.profession }),
    ...(manifest.category === undefined ? {} : { category: manifest.category }),
    ...(manifest.avatar === undefined ? {} : { avatar: manifest.avatar }),
  };
}

/**
 * 包的插件投影**不按启用集合裁**（与迁移前同一条行为）：投影只是展示字段，召唤得动与否由
 * 召唤闸单独裁决。
 */
async function packageListingOf(host: ToposHost, pkg: LoadedExpertPackage): Promise<SummonListing> {
  return (await materializeExpertPackageProjection(
    host.pluginContributions,
    pkg,
    packageListingBase(pkg),
  )) as SummonListing;
}

/**
 * 整份目录。**包赢**：插件条目与某个专家包同形状同标识时只留包那一张——两处同一个答案，
 * 否则「卡片上写着包里那一位，开口说话的却是另一位」。
 */
export async function listSummonable(
  host: ToposHost,
  workspace: WorkspaceContext,
): Promise<SummonCatalog> {
  const enabled = await enabledPluginIdsOf(host);
  const packages = await hostExpertPackagesOf(host);
  const fromPackages = await Promise.all(packages.map((one) => packageListingOf(host, one)));
  const covered = new Set(fromPackages.map((one) => `${one.shape}:${one.id}`));
  const fromPlugins = (
    await listPluginSummonables(host.pluginContributions, { workspace }, enabled)
  ).filter((one) => !covered.has(`${one.shape}:${one.id}`));
  const all: readonly SummonListing[] = [...fromPackages, ...fromPlugins];
  return Object.freeze({
    experts: Object.freeze(all.filter((one) => one.shape === 'agent')),
    groups: Object.freeze(all.filter((one) => one.shape === 'group')),
  });
}

/** 这个引用指到的专家包（只认平台自己的来源）。 */
export function summonedPackageOf(
  packages: readonly LoadedExpertPackage[],
  ref: SummonRef | undefined,
): LoadedExpertPackage | undefined {
  if (ref?.provider !== EXPERT_PACKAGE_SUMMON_PROVIDER) {
    return undefined;
  }
  return packages.find((one) => one.manifest.id === ref.id);
}

function providerTitleOf(host: ToposHost, provider: string): string {
  const entry = pluginCatalogOf(host).find((one) => one.manifest.id === provider);
  const title = entry?.manifest.capability?.title;
  return typeof title === 'string' && title.trim() !== '' ? title : '提供它的插件';
}

/** 「所需的插件没在运行」那一句（三段式：发生了什么 / 为什么 / 下一步）。 */
function providerUnavailable(host: ToposHost, ref: SummonRef): HostError {
  const title = providerTitleOf(host, ref.provider);
  return new HostError(
    'SUMMON_PROVIDER_UNAVAILABLE',
    `无法召唤「${ref.id}」：它由「${title}」提供，而该插件当前未启用。` +
      '插件未启用时它列不出、也不能在对话中工作。' +
      `请打开「插件」页的「插件」页签，启用「${title}」后重试。`,
    { details: { pluginId: ref.provider } },
  );
}

function groupsUnavailable(): HostError {
  return new HostError(
    'SUMMON_NEEDS_PROVIDER',
    '这个 Agent 小队需要提供协作能力的插件才能分工协作，当前没有启用这样的插件。' +
      '未启用时召唤只会得到主理人一人独立完成全部工作。' +
      '请打开「插件」页的「插件」页签，启用提供协作能力的插件后重试。',
  );
}

function notFound(ref: SummonRef, available: readonly string[]): HostError {
  return new HostError(
    'SUMMON_NOT_FOUND',
    `未找到「${ref.id}」。${
      available.length === 0
        ? '当前没有可召唤的 Agent。请在「插件」页确认提供它的插件已启用。'
        : `当前可召唤的为：${available.join(' / ')}，请从中选择后重试。`
    }`,
  );
}

/** 一次召唤的解释：人格，以及「这一位不由主模型作答」时装配那一侧的拒绝。 */
export interface SummonResolution {
  readonly persona?: AgentDefinition | undefined;
  readonly unrouted?: { readonly message: string } | undefined;
}

/**
 * 解释一个引用；**召唤不动即抛**（不存在、提供方不在运行、一组却没有协作能力）。
 * 选择那一刻与每一轮装配都走这一个函数：先召唤、后去插件页停用，同一个洞换个时序又开。
 */
export async function resolveSummon(
  host: ToposHost,
  workspace: WorkspaceContext,
  ref: SummonRef,
  packages?: readonly LoadedExpertPackage[],
): Promise<SummonResolution> {
  const enabled = await enabledPluginIdsOf(host);
  if (ref.provider === EXPERT_PACKAGE_SUMMON_PROVIDER) {
    const all = packages ?? (await hostExpertPackagesOf(host));
    const pkg = all.find((one) => one.manifest.id === ref.id);
    if (pkg === undefined) {
      throw notFound(
        ref,
        all.map((one) => one.manifest.id),
      );
    }
    if (
      expertPackageShapeOf(pkg.manifest) === 'group' &&
      !pluginPackageGroupsAvailable(host.pluginContributions, enabled)
    ) {
      throw groupsUnavailable();
    }
    return { persona: pkg.roster.lead };
  }
  const lookup = await resolvePluginSummon(host.pluginContributions, ref, { workspace }, enabled);
  if (lookup.status === 'unavailable') {
    throw providerUnavailable(host, ref);
  }
  if (lookup.status === 'not-found') {
    const catalog = await listSummonable(host, workspace);
    throw notFound(
      ref,
      [...catalog.experts, ...catalog.groups]
        .filter((one) => one.provider === ref.provider)
        .map((one) => one.id),
    );
  }
  return lookup.resolution;
}

/** 删除一条可召唤项：只交给它的提供方；平台自己的来源（专家包）一律不可删。 */
export async function removeSummonable(
  host: ToposHost,
  workspace: WorkspaceContext,
  ref: SummonRef,
): Promise<boolean> {
  if (ref.provider === EXPERT_PACKAGE_SUMMON_PROVIDER) {
    return false;
  }
  return removePluginSummonable(
    host.pluginContributions,
    ref,
    { workspace },
    await enabledPluginIdsOf(host),
  );
}

/** 召唤改不动：这条会话整条归一个插件（会话归属事实），召唤在这里不会生效。 */
export const SUMMON_SESSION_HELD_CODE = 'SUMMON_SESSION_HELD';

/**
 * **整条归属插件的会话一律不许改召唤**（fail-closed，design §23.21 偏差 ① 的更正）。
 *
 * 这类会话的每一句由归属插件认领，主模型这条路走不到：放行召唤只会得到一枚「看起来召唤了」的
 * 芯片，而说话的仍是归属插件。错误只带码与归属插件标识，文字由界面按插件目录的显示名拼。
 */
async function refuseHeldSession(workspace: WorkspaceContext, sessionId: string): Promise<void> {
  const holder = sessionHolderOf(
    await openSessionLog({ store: workspace.events, sessionId }).records(),
  );
  if (holder !== undefined) {
    throw new HostError(
      SUMMON_SESSION_HELD_CODE,
      '无法在此会话中召唤 Agent。此会话由插件处理，召唤的 Agent 不会在这里作答。如需召唤，请新建任务后再召唤。',
      { httpStatus: 409, details: { pluginId: holder } },
    );
  }
}

/**
 * 改选这条会话带着谁。**串行**：同一会话的两次改选不交错；改选前后涉及的提供方先各自接管或
 * 收回这条会话（`transition`，例如交给别处执行），再由平台落定——写会话文档、留一条「用户召唤了
 * 谁」的扩展事件，写不进日志即回滚会话文档。平台不知道提供方接管时做了什么。
 */
export async function applySummon(
  host: ToposHost,
  workspace: WorkspaceContext,
  sessionId: string,
  summoned: SummonRef | undefined,
): Promise<void> {
  const transition = async () => {
    const before = await readSessionSummonState(workspace, sessionId);
    const previous = before.summoned;
    if (summoned !== undefined) {
      // 取消召唤放行（它不会把任何一位带进这条会话）；召唤一位才拒。
      await refuseHeldSession(workspace, sessionId);
      await resolveSummon(host, workspace, summoned);
    }
    const enabled = await enabledPluginIdsOf(host);
    await transitionPluginSummon(
      host.pluginContributions,
      {
        workspace,
        sessionId,
        previous,
        next: summoned,
        slots: createPluginExtensionSlotAccess(host.pluginContributions, undefined, {
          enabledPluginIds: enabled,
        }),
      },
      async ({ delegates }) => {
        await writeSessionSummon(workspace, sessionId, summoned, delegates);
        try {
          await recordSummon(workspace, sessionId, summoned);
        } catch (cause) {
          await writeSessionSummon(workspace, sessionId, previous, before.delegates);
          throw cause;
        }
      },
      enabled,
    );
  };
  await runSummonExclusive(workspace, sessionId, transition);
}

/** 同一会话的召唤改选串行（改选、平台收回共用这一把锁）。 */
export async function runSummonExclusive<T>(
  workspace: WorkspaceContext,
  sessionId: string,
  task: () => Promise<T>,
): Promise<T> {
  const key = path.posix.join('summon-transitions', workspace.workspaceId, `${sessionId}.json`);
  const exclusive = workspace.process.docs.runExclusive;
  if (exclusive !== undefined) {
    return exclusive.call(workspace.process.docs, key, task) as Promise<T>;
  }
  let result: T | undefined;
  await runLocalSummonTransition(workspace.process.docs, key, async () => {
    result = await task();
  });
  return result as T;
}

async function runLocalSummonTransition(
  owner: object,
  key: string,
  transition: () => Promise<void>,
): Promise<void> {
  let pending = localSummonTransitions.get(owner);
  if (pending === undefined) {
    pending = new Map();
    localSummonTransitions.set(owner, pending);
  }
  const previous = pending.get(key) ?? Promise.resolve();
  const current = previous.catch(() => undefined).then(transition);
  pending.set(key, current);
  try {
    await current;
  } finally {
    if (pending.get(key) === current) {
      pending.delete(key);
    }
  }
}
