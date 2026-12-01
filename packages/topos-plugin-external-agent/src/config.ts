import { mutateSystemConfig, readSystemConfig, type DocStore } from '@topos/core';
import type { AgentProfile } from './ports.js';
import type { AgentAvailability, AgentAvailabilityState } from './check.js';
import { record } from './providers/shared.js';
import { failureCauseOf } from './failure-cause.js';
import { continuationPolicyOf, type ContinuationPolicy } from './continuation-policy.js';
import { checkableProfiles, engineOfProfileId } from './engine/engines.js';

export const EXTERNAL_AGENT_NAMESPACE = 'topos.external-agent';
export interface ExternalAgentConfig {
  readonly incrementalContext?: boolean;
  readonly continuation?: ContinuationPolicy;
  readonly version: 1;
  readonly profiles: readonly AgentProfile[];
  /**
   * **上一次检查的结论，一个档案至多一条。**
   *
   * 它记的是**观测**不是配置：「这个命令行程序在本机装没装、登没登录」会过期——用户
   * 可能卸载了、换了路径、退了登录。因此每条都带着 `checkedAt`，界面据此说得出
   * 「什么时候看到的」；只报一个状态词而不报时刻，等于替用户断言"现在就是这样"。
   *
   * 从前这一格根本不存在：结论只活在配置页那个组件的 `useState` 里，页面一关就没了，
   * 于是每次重新打开三张卡一律显示「未检查」——而用户上一分钟才刚查过。
   */
  readonly checks: readonly AgentAvailability[];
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

const DEFAULTS: ExternalAgentConfig = {
  version: 1,
  profiles: [
    {
      id: 'codex',
      name: 'Codex',
      provider: 'codex',
      command: 'codex',
      model: 'gpt-6-astra',
      enabled: true,
    },
    { id: 'claude', name: 'Claude Code', provider: 'claude', command: 'claude', enabled: true },
    {
      id: 'antigravity',
      name: 'Antigravity CLI',
      provider: 'antigravity',
      command: 'agy',
      enabled: true,
    },
  ],
  checks: [],
};

export function externalConfigOf(
  extensions: Readonly<Record<string, unknown>>,
): ExternalAgentConfig {
  const raw = extensions[EXTERNAL_AGENT_NAMESPACE];
  if (raw === undefined) {
    return structuredClone(DEFAULTS);
  }
  const value = record(raw);
  if (value.version !== 1 || !Array.isArray(value.profiles)) {
    throw new Error('Agent 运行时配置版本或档案列表无效。');
  }
  const profiles = value.profiles.map(profileOf);
  if (new Set(profiles.map((profile) => profile.id)).size !== profiles.length) {
    throw new Error('Agent 运行时档案标识不得重复。');
  }
  return {
    version: 1,
    profiles,
    checks: checksOf(value.checks, profiles),
    ...(typeof value.incrementalContext === 'boolean'
      ? { incrementalContext: value.incrementalContext }
      : {}),
    ...(value.continuation === undefined
      ? {}
      : { continuation: continuationPolicyOf(value.continuation) }),
  };
}

export function updateContinuationPolicy(docs: DocStore, raw: unknown) {
  if (raw === undefined) {
    throw new Error('请提供完整的自动续接策略。');
  }
  const continuation = continuationPolicyOf(raw);
  return updateExternalConfig(docs, (config) => ({ ...config, continuation }));
}

export function updateIncrementalContext(docs: DocStore, enabled: unknown) {
  if (typeof enabled !== 'boolean') {
    throw new Error('请指定是否启用增量上下文。');
  }
  return updateExternalConfig(docs, (config) => ({ ...config, incrementalContext: enabled }));
}

/**
 * **读检查结论：坏了就丢，不抛。**
 *
 * 与 `profileOf` 刻意相反。配置读不动该当场拦住用户——那是他亲手写的东西，糊弄过去
 * 会让后面每一步都建在错的前提上。检查结论不是：它是这个程序自己写下的缓存，一条写坏的
 * 缓存只该被当成"这一格没查过"，不该让整个配置页打不开。
 *
 * 顺带丢掉两类无主记录：**指向已删档案的**（那个档案的结论已经没有对象了），以及
 * **同一档案的重复条目**（保留先出现的那条，避免"到底哪条作数"这种说不清的状态）。
 * 各款引擎的合成档案（按引擎取的结论，P1-f）始终算有主。
 */
function checksOf(raw: unknown, profiles: readonly AgentProfile[]): readonly AgentAvailability[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const known = new Set(checkableProfiles(profiles).map((profile) => profile.id));
  const kept = new Map<string, AgentAvailability>();
  for (const entry of raw) {
    const check = checkOf(entry);
    if (check !== undefined && known.has(check.profileId) && !kept.has(check.profileId)) {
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

export function profileOf(raw: unknown): AgentProfile {
  const value = record(raw);
  if (typeof value.id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,31}$/u.test(value.id)) {
    throw new Error('档案标识必须是 1 至 32 位小写字母、数字或连字符。');
  }
  if (
    value.provider !== 'codex' &&
    value.provider !== 'claude' &&
    value.provider !== 'gemini' &&
    value.provider !== 'antigravity'
  ) {
    throw new Error('不支持指定的 Agent 运行时类型。');
  }
  if (typeof value.enabled !== 'boolean') {
    throw new Error('档案启停设置无效。');
  }
  const name = requiredText(value.name, '显示名称');
  const command = requiredText(value.command, '程序路径');
  const model = value.model === undefined ? undefined : requiredText(value.model, '模型');
  const effort = value.effort === undefined ? undefined : requiredText(value.effort, '思考强度');
  return {
    id: value.id,
    provider: value.provider,
    enabled: value.enabled,
    name,
    command,
    ...(model === undefined ? {} : { model }),
    ...(effort === undefined ? {} : { effort }),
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

export async function upsertExternalProfile(
  docs: DocStore,
  raw: unknown,
): Promise<ExternalAgentConfig> {
  const profile = profileOf(raw);
  return updateExternalConfig(docs, (config) => ({
    ...config,
    profiles: [...config.profiles.filter((item) => item.id !== profile.id), profile],
    /*
     * **程序路径一改，上一次的结论立即作废。**
     *
     * 那条记录说的是**那个**程序在本机的状态；换了路径之后它既不是这个程序的结论，
     * 也没法说明这个程序的情况——留着它，界面会拿旧程序的「可用」去描述新路径。
     * 只改显示名或启停不算：那两件事动不了"能不能跑"。
     */
    checks: executionChanged(config.profiles, profile)
      ? config.checks.filter((check) => check.profileId !== profile.id)
      : config.checks,
  }));
}

function executionChanged(profiles: readonly AgentProfile[], profile: AgentProfile): boolean {
  // 引擎的合成档案不在配置里：程序与提供方对得上就是同一款程序，模型不影响检查结论。
  const engine = engineOfProfileId(profile.id);
  if (engine !== undefined) {
    return profile.command !== engine.command || profile.provider !== engine.provider;
  }
  const previous = profiles.find((item) => item.id === profile.id);
  return (
    previous === undefined ||
    ['command', 'provider', 'model', 'effort'].some(
      (key) => previous[key as keyof AgentProfile] !== profile[key as keyof AgentProfile],
    )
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
    // 在同一个配置事务中校验快照和写回，避免检查期间的修改被旧结果覆盖。
    if (
      availability.profileId !== checkedProfile.id ||
      executionChanged(config.profiles, checkedProfile)
    ) {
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

export async function removeExternalProfile(
  docs: DocStore,
  id: string,
): Promise<ExternalAgentConfig> {
  return updateExternalConfig(docs, (config) => ({
    ...config,
    profiles: config.profiles.filter((item) => item.id !== id),
    checks: config.checks.filter((check) => check.profileId !== id),
  }));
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
    if (executionChanged(config.profiles, profile)) {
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
