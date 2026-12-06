/**
 * **会话输入认领（U19）的平台判定**：按注册顺序问每个已启用的 `session-input` 贡献，
 * 至多一个认领。组合根只负责把结果落到自己的会话表上（回显、相位、排队），不在这里。
 */
import type {
  PluginIdentity,
  PluginSessionContextFragment,
  PluginSessionInput,
  PluginSessionInputClaim,
  PluginSessionInputContext,
  PluginSessionInputContribution,
  PluginSessionPersona,
  PluginSessionQueueAction,
  PluginSessionQueueContext,
  PluginSessionQueueParams,
  PluginSessionRef,
  PluginSessionReleaseContext,
} from '@topos/plugin-node-api';
import type { PluginSessionEngineSelection } from '@topos/plugin-contract';

import type {
  OwnedPluginContribution,
  PluginContributionRegistry,
} from './contribution-registry.js';
import { invokeGuardedPluginContribution } from './generation-invocation-guards.js';

type JsonRecord = Readonly<Record<string, unknown>>;

/** 两个插件同时认领同一句输入：整句拒收，谁都不启动。 */
export class DuplicateSessionInputClaimError extends Error {
  readonly code = 'DUPLICATE_SESSION_INPUT_CLAIM';

  constructor(first: string, second: string) {
    super(`DUPLICATE_SESSION_INPUT_CLAIM：同一句输入同时被 ${first} 与 ${second} 认领。`);
    this.name = 'DuplicateSessionInputClaimError';
  }
}

/** 认领结果不是闭合的三种之一：当作提供方错误抛给提交方，不当成「没认领」。 */
export class InvalidSessionInputClaimError extends Error {
  readonly code = 'INVALID_SESSION_INPUT_CLAIM';

  constructor(pluginId: string) {
    super(`INVALID_SESSION_INPUT_CLAIM：${pluginId} 返回的认领结果不合规。`);
    this.name = 'InvalidSessionInputClaimError';
  }
}

export interface SessionInputClaimRequest {
  readonly session: PluginSessionRef;
  readonly input: Omit<
    PluginSessionInput,
    'annotation' | 'state' | 'engine' | 'persona' | 'context'
  > & {
    /** 客户端交来的整份附注，键为插件标识；平台只按键分发，不读内容。 */
    readonly annotations?: Readonly<Record<string, JsonRecord>> | undefined;
    /** 本句点名的执行引擎：选择、会话人格与上下文只交给 `owner` 自己，别的插件看不到。 */
    readonly engine?:
      | {
          readonly owner: string;
          readonly selection: PluginSessionEngineSelection;
          readonly persona?: PluginSessionPersona | undefined;
          readonly context?: readonly PluginSessionContextFragment[] | undefined;
        }
      | undefined;
    /** 上一次交平台排队的那个插件留下的私有状态，只交回它自己。 */
    readonly claimState?: { readonly pluginId: string; readonly state: JsonRecord } | undefined;
  };
  readonly fromQueue: boolean;
  readonly phase: PluginSessionInputContext['phase'];
  readonly backlog: boolean;
  /** 平台为这一句预先分配的轮次；按轮认领时它就是这一轮的运行标识。 */
  readonly turn: PluginSessionInputContext['turn'];
  transformInput(text: string): Promise<string>;
  /**
   * 只问这一个插件：会话日志里的归属事实（认领者插件标识），或本句点名的引擎拥有者。
   * 给了就只问它一个：别的插件不能借认领截走一条已归属的会话或点了名的一句。
   */
  readonly heldBy?: string | undefined;
}

export type PluginSessionInputClaimResult =
  | { readonly kind: 'unclaimed' }
  | {
      readonly kind: 'claimed';
      readonly plugin: PluginIdentity;
      readonly start: () => void;
      readonly holdSession: boolean;
      /** 认领者交回的插话入口；不给即这一轮不收插话。 */
      readonly steer?: NonNullable<Extract<PluginSessionInputClaim, { kind: 'claimed' }>['steer']>;
    }
  | { readonly kind: 'queued'; readonly plugin: PluginIdentity; readonly state: JsonRecord };

function contributionOf(value: unknown): PluginSessionInputContribution | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined;
  }
  const contribution = value as Partial<PluginSessionInputContribution>;
  return typeof contribution.claim === 'function'
    ? (contribution as PluginSessionInputContribution)
    : undefined;
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function inputFor(request: SessionInputClaimRequest, pluginId: string): PluginSessionInput {
  const { annotations, claimState, engine, ...input } = request.input;
  const annotation = annotations?.[pluginId];
  const state = claimState?.pluginId === pluginId ? claimState.state : undefined;
  return Object.freeze({
    ...input,
    ...(engine?.owner === pluginId ? { engine: Object.freeze({ ...engine.selection }) } : {}),
    ...(engine?.owner === pluginId && engine.persona !== undefined
      ? { persona: Object.freeze({ ...engine.persona }) }
      : {}),
    ...(engine?.owner === pluginId && engine.context !== undefined && engine.context.length > 0
      ? { context: Object.freeze(engine.context.map((one) => Object.freeze({ ...one }))) }
      : {}),
    ...(annotation === undefined ? {} : { annotation: structuredClone(annotation) }),
    ...(state === undefined ? {} : { state: structuredClone(state) }),
  });
}

function validClaim(pluginId: string, claim: unknown): PluginSessionInputClaim {
  if (isRecord(claim)) {
    if (claim.kind === 'unclaimed') {
      return claim as PluginSessionInputClaim;
    }
    if (
      claim.kind === 'claimed' &&
      typeof claim.start === 'function' &&
      (claim.holdSession === undefined || claim.holdSession === true)
    ) {
      return claim as PluginSessionInputClaim;
    }
    if (claim.kind === 'queued' && isRecord(claim.state)) {
      return claim as PluginSessionInputClaim;
    }
  }
  throw new InvalidSessionInputClaimError(pluginId);
}

interface Taken {
  readonly plugin: PluginIdentity;
  readonly claim: Exclude<PluginSessionInputClaim, { kind: 'unclaimed' }>;
}

function abandonAll(taken: readonly Taken[], reason: Error): void {
  for (const one of taken) {
    if (one.claim.kind !== 'claimed') {
      continue;
    }
    try {
      one.claim.abandon?.(reason);
    } catch {
      // 释放失败不能盖住真正的拒收原因；认领者自己的资源由它的作用域兜底回收。
    }
  }
}

function enabledRecords(
  registry: PluginContributionRegistry | undefined,
  enabledPluginIds: ReadonlySet<string> | undefined,
) {
  return (registry?.list('session-input') ?? []).flatMap((record) => {
    if (enabledPluginIds !== undefined && !enabledPluginIds.has(record.plugin.id)) {
      return [];
    }
    // 正在排空或已停用的那一代不再认领，也不再接管队列。
    if (registry?.generationState(record.plugin) !== 'active') {
      return [];
    }
    const contribution = contributionOf(record.value);
    return contribution === undefined ? [] : [{ record, contribution }];
  });
}

/**
 * 问一遍所有已启用的认领者。**任一认领者抛错即原样抛给提交方**——认领失败不得被当成
 * 「没人认领」落到主模型上；已经认领的那些随之 `abandon`，谁都不启动。
 */
export async function claimPluginSessionInput(
  registry: PluginContributionRegistry | undefined,
  request: SessionInputClaimRequest,
  enabledPluginIds?: ReadonlySet<string>,
): Promise<PluginSessionInputClaimResult> {
  const taken: Taken[] = [];
  for (const { record, contribution } of enabledRecords(registry, enabledPluginIds)) {
    if (request.heldBy !== undefined && record.plugin.id !== request.heldBy) {
      continue;
    }
    let claim: PluginSessionInputClaim;
    try {
      claim = validClaim(
        record.plugin.id,
        await invokeGuardedPluginContribution(registry, record, () =>
          contribution.claim(
            Object.freeze({
              session: request.session,
              input: inputFor(request, record.plugin.id),
              fromQueue: request.fromQueue,
              phase: request.phase,
              backlog: request.backlog,
              turn: Object.freeze({ runId: request.turn.runId }),
              transformInput: request.transformInput,
            }),
          ),
        ),
      );
    } catch (error) {
      abandonAll(taken, error instanceof Error ? error : new Error(String(error)));
      throw error;
    }
    if (claim.kind !== 'unclaimed') {
      taken.push({ plugin: record.plugin, claim });
    }
  }
  if (taken.length > 1) {
    const duplicate = new DuplicateSessionInputClaimError(taken[0]!.plugin.id, taken[1]!.plugin.id);
    abandonAll(taken, duplicate);
    throw duplicate;
  }
  const only = taken[0];
  if (only === undefined) {
    return Object.freeze({ kind: 'unclaimed' });
  }
  return only.claim.kind === 'claimed'
    ? Object.freeze({
        kind: 'claimed',
        plugin: only.plugin,
        start: only.claim.start,
        holdSession: only.claim.holdSession === true,
        ...(typeof only.claim.steer === 'function' ? { steer: only.claim.steer } : {}),
      })
    : Object.freeze({
        kind: 'queued',
        plugin: only.plugin,
        state: structuredClone(only.claim.state),
      });
}

function queueRecordOf(
  registry: PluginContributionRegistry | undefined,
  pluginId: string,
):
  | {
      readonly record: OwnedPluginContribution;
      readonly act: NonNullable<PluginSessionInputContribution['queue']>['act'];
    }
  | undefined {
  for (const { record, contribution } of enabledRecords(registry, undefined)) {
    if (record.plugin.id === pluginId && contribution.queue !== undefined) {
      const queue = contribution.queue;
      return { record, act: (...args) => queue.act(...args) };
    }
  }
  return undefined;
}

/** 认领者是否自带队列。平台据此决定 `session.queue.*` 转给谁。 */
export function pluginSessionQueueDeclared(
  registry: PluginContributionRegistry | undefined,
  pluginId: string,
): boolean {
  return queueRecordOf(registry, pluginId) !== undefined;
}

/** 把一次队列动作转给认领者自己的队列；只在调用方已确认它是本会话的认领者之后调用。 */
export async function actOnPluginSessionQueue(
  registry: PluginContributionRegistry | undefined,
  pluginId: string,
  session: PluginSessionRef,
  action: PluginSessionQueueAction,
  params: PluginSessionQueueParams,
  context: PluginSessionQueueContext,
): Promise<unknown> {
  const found = queueRecordOf(registry, pluginId);
  if (found === undefined) {
    throw new Error(`插件 ${pluginId} 没有声明会话队列。`);
  }
  return invokeGuardedPluginContribution(registry, found.record, () =>
    found.act(session, action, params, context),
  );
}

/**
 * 平台收回一条会话：交给登记过的代管方 `release`（召唤提供方停用、召唤由平台取消时）。
 * 只问**这一个**插件正在运行的那一代；它不在运行即返回 `false`（不在运行的代管方本就认领不了
 * 输入，等它重新启用时会话的召唤早已取消）。收回抛错原样上抛：收不回就不能当作已经收回。
 */
export async function releasePluginSessionInput(
  registry: PluginContributionRegistry | undefined,
  pluginId: string,
  context: PluginSessionReleaseContext,
  enabledPluginIds?: ReadonlySet<string>,
): Promise<boolean> {
  for (const { record, contribution } of enabledRecords(registry, enabledPluginIds)) {
    const release = contribution.release;
    if (record.plugin.id !== pluginId || release === undefined) {
      continue;
    }
    await invokeGuardedPluginContribution(registry, record, () =>
      release.call(contribution, context),
    );
    return true;
  }
  return false;
}
