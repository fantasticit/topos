/**
 * **Claude Code 订阅额度 → 平台的来源额度快照（P2-10）。**
 *
 * 数据只走 SDK 类型里实际声明的接口（`@anthropic-ai/claude-agent-sdk` 0.3.333 `sdk.d.ts`）：
 *
 *  - 读：`Query.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors })`
 *    （`sdk.d.ts:3442`；底层控制请求 `get_usage` / `skip_behaviors` 见 `:4718`）。方法名本身声明为
 *    实验接口，所以按能力探测：Query 上没有这个函数即按读取失败处理。
 *  - 应答 `SDKControlGetUsageResponse`（`sdk.d.ts:4729`）：`seven_day.utilization` 注释明确是 0–100
 *    的已用百分比，`resets_at` 注释明确是 ISO 8601；`subscription_type` 为 null 表示 API 密钥或
 *    第三方登录，`rate_limits_available` 为 false 时没有订阅限额。
 *  - `rate_limit_event`（`sdk.d.ts:6389`）的 `utilization` / `resetsAt` 没有单位注释，录制里是 0.24 与
 *    秒（`claude-stream-1796133520809.jsonl:32`），与上面不同——**只作重读的触发器**，不取它的数值。
 *
 * 读取来源：有活动的持久会话时在它的 Query 上读（不另起进程）；没有时调 `probe`（用户裁决：起一次
 * 不发消息的受监督进程）。两次主动读取至少间隔 {@link CLAUDE_QUOTA_MIN_INTERVAL_MS}；限流事件在
 * 发出它的 Query 上立即重读，不受这条限频（它不起进程，且只在限额信息变化时才发）。
 *
 * 有效性按 P2-8 规则：读取失败时有旧的有效值 → 尚未更新（保留采集与重置时刻、不给数字），没有 →
 * 暂不可用；重置时刻已过的旧值同样是尚未更新。不按「过了多久」判过期。
 */
import type { PluginSourceQuotaSnapshot } from '@topos/plugin-contract';

import { record } from '../providers/shared.js';

/** 两次主动读取的最小间隔（用户裁决「≥60 秒」）；内部节流，不是产品承诺。 */
export const CLAUDE_QUOTA_MIN_INTERVAL_MS = 60_000;
/** SDK 上读用量的实验方法的准确名称（`sdk.d.ts:3442`）。 */
export const CLAUDE_USAGE_METHOD = 'usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET';
/** 单次读取的上限：程序不回应答时不让平台的询问一直挂着。 */
const READ_TIMEOUT_MS = 30_000;

/** 持久会话把自己的 Query 报给额度：开了、关了、收到一条消息。 */
export interface ClaudeQueryObserver {
  opened(source: object): void;
  closed(source: object): void;
  message(source: object, raw: unknown): void;
}

export interface ClaudeQuotaOptions {
  /** 与该引擎模型行的 `sourceId` 同一键空间。 */
  readonly sourceId: string;
  readonly now: () => number;
  /** 没有活动会话时读一次用量（起一次不发消息的受监督进程）；失败即抛出。 */
  readonly probe: () => Promise<unknown>;
}

function withTimeout<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error('额度读取超时。')), READ_TIMEOUT_MS);
    timer.unref?.();
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

/** 在一个 Query 上读用量；方法不存在（实验接口被移除或改名）即失败。 */
export function readClaudeUsage(source: object): Promise<unknown> {
  const method = (source as Record<string, unknown>)[CLAUDE_USAGE_METHOD];
  if (typeof method !== 'function') {
    return Promise.reject(new Error('本机程序不提供额度读取。'));
  }
  return withTimeout(
    Promise.resolve(
      (method as (options: { skipBehaviors: boolean }) => unknown).call(source, {
        skipBehaviors: true,
      }),
    ),
  );
}

function instantOf(value: unknown): number | undefined {
  const at = typeof value === 'string' ? Date.parse(value) : Number.NaN;
  return Number.isFinite(at) && at > 0 ? at : undefined;
}

/**
 * 应答 → 快照。没有订阅限额、没有订阅类型、没有周窗口 → 不提供订阅额度；形状不认识或周窗口
 * 没有数值 → 抛出（按读取失败处理，不编一个数字）。
 */
export function claudeQuotaOf(
  response: unknown,
  sourceId: string,
  now: number,
): PluginSourceQuotaSnapshot {
  const value = record(response);
  if (typeof value.rate_limits_available !== 'boolean') {
    throw new Error('额度应答形状无法识别。');
  }
  const week = record(record(value.rate_limits).seven_day);
  if (
    !value.rate_limits_available ||
    typeof value.subscription_type !== 'string' ||
    Object.keys(week).length === 0
  ) {
    return { sourceId, state: 'not-subscription', capturedAt: now };
  }
  const used = week.utilization;
  if (typeof used !== 'number' || !Number.isFinite(used)) {
    throw new Error('周额度没有数值。');
  }
  const resetsAt = instantOf(week.resets_at);
  return {
    sourceId,
    state: 'available',
    window: 'week',
    remainingPercent: Math.floor(Math.min(100, Math.max(0, 100 - used))),
    ...(resetsAt === undefined ? {} : { resetsAt }),
    capturedAt: now,
  };
}

export class ClaudeQuota implements ClaudeQueryObserver {
  /** 活动会话的 Query，按打开先后；读时取最近打开的那个。 */
  private readonly live = new Set<object>();
  private last: PluginSourceQuotaSnapshot | undefined;
  private failed = false;
  private attemptedAt: number | undefined;
  private reading: Promise<void> | undefined;

  public constructor(private readonly options: ClaudeQuotaOptions) {}

  public opened(source: object): void {
    this.live.add(source);
  }

  public closed(source: object): void {
    this.live.delete(source);
  }

  public message(source: object, raw: unknown): void {
    if (record(raw).type === 'rate_limit_event' && this.live.has(source)) {
      void this.refresh(source);
    }
  }

  /** 平台来问（菜单打开、摘要出现、回合结算后）：到期才读，否则给当前判定。 */
  public async snapshot(): Promise<PluginSourceQuotaSnapshot> {
    const now = this.options.now();
    if (this.reading !== undefined) {
      await this.reading;
    } else if (
      this.attemptedAt === undefined ||
      now - this.attemptedAt >= CLAUDE_QUOTA_MIN_INTERVAL_MS
    ) {
      await this.refresh([...this.live].at(-1));
    }
    return this.current();
  }

  private refresh(source: object | undefined): Promise<void> {
    this.reading ??= this.read(source).finally(() => {
      this.reading = undefined;
    });
    return this.reading;
  }

  private async read(source: object | undefined): Promise<void> {
    const now = this.options.now();
    this.attemptedAt = now;
    try {
      const response = await (source === undefined
        ? withTimeout(this.options.probe())
        : readClaudeUsage(source));
      this.last = claudeQuotaOf(response, this.options.sourceId, now);
      this.failed = false;
    } catch {
      this.failed = true;
    }
  }

  private current(): PluginSourceQuotaSnapshot {
    const { sourceId } = this.options;
    const last = this.last;
    if (last === undefined || (this.failed && last.state !== 'available')) {
      return { sourceId, state: 'unavailable' };
    }
    const expired = last.resetsAt !== undefined && this.options.now() >= last.resetsAt;
    if (last.state === 'available' && (this.failed || expired)) {
      return {
        sourceId,
        state: 'stale',
        ...(last.resetsAt === undefined ? {} : { resetsAt: last.resetsAt }),
        ...(last.capturedAt === undefined ? {} : { capturedAt: last.capturedAt }),
      };
    }
    return last;
  }
}
