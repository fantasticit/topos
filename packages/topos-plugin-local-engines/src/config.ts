import { mutateSystemConfig, readSystemConfig, type DocStore } from '@topos/core';
import { SESSION_ENGINE_PERMISSIONS, type SessionEnginePermission } from '@topos/plugin-contract';
import type { AgentProfile } from './ports.js';
import type { AgentAvailability, AgentAvailabilityState } from './check.js';
import { record } from './providers/shared.js';
import { failureCauseOf } from './failure-cause.js';
import { EXTERNAL_ENGINES, engineCheckProfile, engineOfProfileId } from './engine/engines.js';

export const EXTERNAL_AGENT_NAMESPACE = 'topos.local-engines';

/**
 * 本插件的配置只有一样：**各款引擎上一次检查的结论**（按引擎的合成档案，一款至多一条）。
 * 引擎不由用户配置档案（`engine/engines.ts`），所以这里没有档案列表。
 */
export interface ExternalAgentConfig {
  readonly version: 1;
  /**
   * 它记的是**观测**不是配置：「这个命令行程序在本机装没装、登没登录」会过期——用户
   * 可能卸载了、换了路径、退了登录。因此每条都带着 `checkedAt`。
   */
  readonly checks: readonly AgentAvailability[];
  /**
   * 用户在设置页定的**新任务默认权限档**（E9）；缺席即从未改过，按平台缺省档（越界询问）走。
   * 只影响之后新建的任务：已有任务的档位记在各自的会话绑定上。
   */
  readonly defaultPermission?: SessionEnginePermission;
}

const AVAILABILITY_STATES: readonly AgentAvailabilityState[] = [
  'not-installed',
  'permission-required',
  'check-failed',
  'incompatible',
  'not-authenticated',
  'auth-unknown',
  'ready',
];

/** 可检查的全部合成档案：每款引擎一份。 */
export function engineCheckProfiles(): readonly AgentProfile[] {
  return EXTERNAL_ENGINES.map(engineCheckProfile);
}

export function externalConfigOf(
  extensions: Readonly<Record<string, unknown>>,
): ExternalAgentConfig {
  const raw = extensions[EXTERNAL_AGENT_NAMESPACE];
  if (raw === undefined) {
    return { version: 1, checks: [] };
  }
  const value = record(raw);
  if (value.version !== 1) {
    throw new Error('Agent 运行时配置版本或档案列表无效。');
  }
  // 认不出的档位当没写：这一格坏了只该回到缺省档，不该让整份配置读不出来。
  const level = (SESSION_ENGINE_PERMISSIONS as readonly unknown[]).includes(value.defaultPermission)
    ? (value.defaultPermission as SessionEnginePermission)
    : undefined;
  return {
    version: 1,
    checks: checksOf(value.checks),
    ...(level === undefined ? {} : { defaultPermission: level }),
  };
}

/** 设置新任务的默认权限档（E9）。 */
export async function setDefaultPermission(
  docs: DocStore,
  level: SessionEnginePermission,
): Promise<ExternalAgentConfig> {
  return updateExternalConfig(docs, (config) => ({ ...config, defaultPermission: level }));
}

/**
 * **读检查结论：坏了就丢，不抛。** 检查结论是这个程序自己写下的缓存，一条写坏的缓存只该被当成
 * 「这一格没查过」。不是引擎合成档案的条目、同一档案的重复条目（保留先出现的那条）一并丢掉。
 */
function checksOf(raw: unknown): readonly AgentAvailability[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const kept = new Map<string, AgentAvailability>();
  for (const entry of raw) {
    const check = checkOf(entry);
    if (
      check !== undefined &&
      engineOfProfileId(check.profileId) !== undefined &&
      !kept.has(check.profileId)
    ) {
      kept.set(check.profileId, check);
    }
  }
  return [...kept.values()];
}

function checkOf(raw: unknown): AgentAvailability | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return undefined;
  }
  const value = raw as Record<string, unknown>;
  const state = value.state as AgentAvailabilityState;
  if (
    typeof value.profileId !== 'string' ||
    typeof value.guideUrl !== 'string' ||
    typeof value.checkedAt !== 'number' ||
    !Number.isFinite(value.checkedAt) ||
    !AVAILABILITY_STATES.includes(state)
  ) {
    return undefined;
  }
  return {
    profileId: value.profileId,
    state,
    checkedAt: value.checkedAt,
    guideUrl: value.guideUrl,
    ...(value.evidence === 'execution' ? { evidence: 'execution' as const } : {}),
    ...(typeof value.evidenceAfter === 'number' && Number.isFinite(value.evidenceAfter)
      ? { evidenceAfter: value.evidenceAfter }
      : {}),
    ...(typeof value.successfulAt === 'number' && Number.isFinite(value.successfulAt)
      ? { successfulAt: value.successfulAt }
      : {}),
    ...(typeof value.version === 'string' ? { version: value.version } : {}),
    ...(typeof value.detail === 'string' ? { detail: value.detail } : {}),
    ...(typeof value.detail === 'string' && value.detailSource === 'program'
      ? { detailSource: 'program' as const }
      : {}),
    ...causeFields(value),
  };
}

/** 类别与原始拒绝码：认不出的值当没写（旧结论没有这两格，照旧可读）。 */
function causeFields(value: Record<string, unknown>): Pick<AgentAvailability, 'cause' | 'reason'> {
  const cause = failureCauseOf(value.cause);
  return {
    ...(cause === undefined ? {} : { cause }),
    ...(typeof value.reason === 'string' && /^[a-z][a-z0-9-]{0,63}$/u.test(value.reason)
      ? { reason: value.reason }
      : {}),
  };
}

export function requiredText(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim() === '' || value.includes('\0')) {
    throw new Error(`${label}必须是非空文本。`);
  }
  return value;
}

export async function readExternalConfig(docs: DocStore): Promise<ExternalAgentConfig> {
  return externalConfigOf((await readSystemConfig(docs)).extensions ?? {});
}

export async function updateExternalConfig(
  docs: DocStore,
  update: (config: ExternalAgentConfig) => ExternalAgentConfig,
): Promise<ExternalAgentConfig> {
  return mutateSystemConfig(docs, (system) => {
    const next = externalConfigOf({
      [EXTERNAL_AGENT_NAMESPACE]: update(externalConfigOf(system.extensions ?? {})),
    });
    return {
      config: { ...system, extensions: { ...system.extensions, [EXTERNAL_AGENT_NAMESPACE]: next } },
      result: next,
    };
  });
}

/** 合成档案的程序与提供方对得上就是同一款程序；模型不影响检查结论。 */
function executionChanged(profile: AgentProfile): boolean {
  const engine = engineOfProfileId(profile.id);
  return (
    engine === undefined ||
    profile.command !== engine.command ||
    profile.provider !== engine.provider
  );
}

/** 记下一次检查的结论。同一个档案是**替换**：两条互相矛盾的结论说不清哪条作数。 */
export async function recordExternalCheck(
  docs: DocStore,
  availability: AgentAvailability,
  checkedProfile: AgentProfile,
  validate?: (() => void) | undefined,
): Promise<ExternalAgentConfig> {
  return updateExternalConfig(docs, (config) => {
    // 调用方的 activation / invocation guard 必须与配置快照在同一写事务中线性化。
    validate?.();
    if (availability.profileId !== checkedProfile.id || executionChanged(checkedProfile)) {
      throw new Error('程序配置已变化，本次检查结果已作废。请重新检查当前配置。');
    }
    return {
      ...config,
      checks: [
        ...config.checks.filter((check) => check.profileId !== availability.profileId),
        retainedExecution(
          config.checks.find((check) => check.profileId === availability.profileId),
          availability,
        ),
      ],
    };
  });
}

function retainedExecution(
  previous: AgentAvailability | undefined,
  next: AgentAvailability,
): AgentAvailability {
  const invalidated =
    ['not-installed', 'incompatible', 'not-authenticated'].includes(next.state) ||
    (previous?.version !== undefined &&
      next.version !== undefined &&
      previous.version !== next.version);
  const evidenceAfter = invalidated ? next.checkedAt : previous?.evidenceAfter;
  next = { ...next, ...(evidenceAfter === undefined ? {} : { evidenceAfter }) };
  if (
    next.state !== 'auth-unknown' ||
    !previous?.successfulAt ||
    previous.successfulAt <= (evidenceAfter ?? -1)
  ) {
    return next;
  }
  return {
    ...next,
    state: 'ready',
    evidence: 'execution',
    successfulAt: previous.successfulAt,
    detail: '最近一次任务调用成功。程序未提供独立登录检查，当前结论来自实际执行。',
  };
}

export async function recordExternalSuccess(
  docs: DocStore,
  profile: AgentProfile,
  at: number,
): Promise<void> {
  await updateExternalConfig(docs, (config) => {
    if (executionChanged(profile)) {
      return config;
    }
    const previous = config.checks.find((check) => check.profileId === profile.id);
    if (
      previous &&
      ((previous.evidenceAfter ?? -1) >= at ||
        (previous.checkedAt >= at && previous.state !== 'auth-unknown'))
    ) {
      return config;
    }
    const availability: AgentAvailability = {
      profileId: profile.id,
      state: 'ready',
      checkedAt: Math.max(at, previous?.checkedAt ?? 0),
      successfulAt: at,
      evidence: 'execution',
      ...(previous?.evidenceAfter === undefined ? {} : { evidenceAfter: previous.evidenceAfter }),
      guideUrl: previous?.guideUrl ?? '',
      ...(previous?.version ? { version: previous.version } : {}),
      detail: '最近一次任务调用成功，已确认该运行时可执行任务。',
    };
    return {
      ...config,
      checks: [...config.checks.filter((check) => check.profileId !== profile.id), availability],
    };
  });
}
