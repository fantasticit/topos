/**
 * 来源额度快照（协议 1.14 起）：声明了整会话引擎的插件经 `sessionEngines[].quota` control
 * 交出「它的某个模型来源此刻还剩多少订阅额度」。
 *
 * 平台只渲染，不解析任何厂商载荷：快照只有来源、窗口、剩余、重置、采集时点与有效性六格。
 * 过期与否由提供方按可证明的依据判定（窗口已滚动、读取失败），平台在渲染时只再补一条
 * 「重置时刻已过」——那是按定义失效，不靠猜时长。
 */
import { recordOf } from './surface-parse-utils.js';
import type { PluginProtocolVersion } from './types.js';

/** 有效性：有效 / 暂不可用 / 尚未更新（旧值已过期）/ 当前登录不提供订阅额度。 */
export type SourceQuotaState = 'available' | 'unavailable' | 'stale' | 'not-subscription';
/** 本期只有周窗口。 */
export type SourceQuotaWindow = 'week';

export interface PluginSourceQuotaSnapshot {
  /** 与该插件引擎行的 `sourceId` 同一键空间。 */
  readonly sourceId: string;
  readonly state: SourceQuotaState;
  readonly window?: SourceQuotaWindow;
  /** 0–100 的整数，只在 `state === 'available'` 时有。 */
  readonly remainingPercent?: number;
  /** 当前窗口的重置时刻（epoch ms），提供方给出时才有。 */
  readonly resetsAt?: number;
  /** 快照采集时刻（epoch ms）。 */
  readonly capturedAt?: number;
}

export const SOURCE_QUOTA_STATES: readonly SourceQuotaState[] = Object.freeze([
  'available',
  'unavailable',
  'stale',
  'not-subscription',
]);

/** `sessionEngines[].quota` 引入的最低协议次版本：只加不改，抬次版本。 */
export const SOURCE_QUOTA_MIN_PROTOCOL: PluginProtocolVersion = Object.freeze({
  major: 1,
  minor: 14,
});

const SOURCE_LIMIT = 256;

function stateOf(value: unknown): SourceQuotaState {
  // 未知值按「暂不可用」：新提供方多发的状态在旧平台上不会被当成有效数字。
  return (SOURCE_QUOTA_STATES as readonly unknown[]).includes(value)
    ? (value as SourceQuotaState)
    : 'unavailable';
}

function instantOf(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;
}

function percentOf(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.floor(Math.min(100, Math.max(0, value)))
    : undefined;
}

/**
 * 闭合解析一条快照；没有来源标识即整条不收。声称有效时：没有可比的周窗口按「不提供订阅
 * 额度」，缺剩余按「暂不可用」——两者都不得显示成一个数字。
 */
export function sourceQuotaSnapshotOf(value: unknown): PluginSourceQuotaSnapshot | undefined {
  const row = recordOf(value);
  const sourceId = row?.sourceId;
  if (
    !row ||
    typeof sourceId !== 'string' ||
    sourceId.trim() === '' ||
    sourceId.length > SOURCE_LIMIT
  ) {
    return undefined;
  }
  let state = stateOf(row.state);
  const remainingPercent = percentOf(row.remainingPercent);
  if (state === 'available' && row.window !== 'week') {
    state = 'not-subscription';
  } else if (state === 'available' && remainingPercent === undefined) {
    state = 'unavailable';
  }
  const resetsAt = instantOf(row.resetsAt);
  const capturedAt = instantOf(row.capturedAt);
  return Object.freeze({
    sourceId,
    state,
    ...(state === 'available' && remainingPercent !== undefined
      ? { window: 'week' as const, remainingPercent }
      : {}),
    ...(resetsAt === undefined ? {} : { resetsAt }),
    ...(capturedAt === undefined ? {} : { capturedAt }),
  });
}
