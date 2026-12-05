/**
 * **Codex 订阅额度 → 平台的来源额度快照（P2-9）。**
 *
 * 字段只取 `research/codex-schema`（codex-cli 0.171.0）：
 *
 *  - 登录方式：`account/read`（`ClientRequest.json`:7134，`params` 必填，`GetAccountParams` 只有可选的
 *    `refreshToken`）→ `GetAccountResponse.account`（`v2/GetAccountResponse.json`:118，可为 null）的
 *    `type`（:4–69：`apiKey` / `chatgpt` / `amazonBedrock` / `gcp`）。只有 `chatgpt` 是订阅登录；账号
 *    对象里还有邮箱，**只取 `type`**，不记、不上屏其他字段。
 *  - 读：`account/rateLimits/read`（`ClientRequest.json`:6774，`params` 可为空）→
 *    `GetAccountRateLimitsResponse.rateLimits`（`v2/GetAccountRateLimitsResponse.json`:253–269，必填，
 *    「向后兼容的单桶视图」）的 `primary` / `secondary` → `RateLimitWindow`（:192–209）：`usedPercent`
 *    必填、`windowDurationMins` 与 `resetsAt` 可空。**不预设哪一格是周窗口**：按 `windowDurationMins`
 *    等于 10080 认周窗口（V07 实测 primary 就是 10080）。`resetsAt` schema 只标 int64，V07 与实时时钟
 *    交叉验证为**秒**（录制 `codex-catalog-1796131557528.jsonl:9`）。剩余 = 100 − usedPercent，夹到
 *    0–100 后向下取整。
 *  - 更新：`account/rateLimits/updated`（`ServerNotification.json`:6773，不带 `threadId`）是**稀疏滚动
 *    更新**（`v2/AccountRateLimitsUpdatedNotification.json`:172：把给出的值合并进最近一次读取；可空的
 *    元数据缺席不清空旧值）。合并只动同一限额桶（`limitId`）、同一窗口（同 `windowDurationMins`）里
 *    给出的字段；窗口换了时长就是另一个窗口，**不继承**旧窗口的任何值。
 *
 * 有效性按 p2-plan §3.5 与 P2-8：读取失败时有旧的有效值 → 尚未更新，没有 → 暂不可用；重置时刻已过 →
 * 尚未更新；产生快照的那一代进程退役 → 尚未更新（直到再读成功或活着的一代推来更新）。不按「过了多久」
 * 判过期。两次主动读取至少间隔 60 秒；更新通知不发请求，不受限。
 */
import type { PluginSourceQuotaSnapshot } from '@topos/plugin-contract';

import type { CodexAccountObserver } from '../providers/codex-host.js';
import type { CodexRequest } from '../providers/codex-models.js';
import { record } from '../providers/shared.js';
import { QUOTA_MIN_INTERVAL_MS, withReadTimeout } from './quota-policy.js';

export const CODEX_QUOTA_MIN_INTERVAL_MS = QUOTA_MIN_INTERVAL_MS;
/** 周窗口的时长（分钟）。 */
const WEEK_MINUTES = 10_080;
const SLOTS = ['primary', 'secondary'] as const;
type Slot = (typeof SLOTS)[number];

/** 一次主动读取的结果：非订阅登录不读限额。 */
export interface CodexQuotaReading {
  readonly subscribed: boolean;
  /** `GetAccountRateLimitsResponse.rateLimits` 原样（`RateLimitSnapshot`）。 */
  readonly rateLimits?: unknown;
}

/** 先问登录方式，只有订阅登录才读限额。形状不认识即抛出（按读取失败处理）。 */
export async function readCodexQuota(request: CodexRequest): Promise<CodexQuotaReading> {
  const account = await request('account/read', {});
  if (!('account' in account)) {
    throw new Error('账号应答形状无法识别。');
  }
  if (record(account.account).type !== 'chatgpt') {
    return { subscribed: false };
  }
  const limits = await request('account/rateLimits/read', {});
  if (typeof limits.rateLimits !== 'object' || limits.rateLimits === null) {
    throw new Error('额度应答形状无法识别。');
  }
  return { subscribed: true, rateLimits: limits.rateLimits };
}

interface Window {
  readonly usedPercent: number;
  /** 秒。 */
  readonly resetsAt?: number;
}

/** 合并后的当前视图。 */
interface Limits {
  readonly subscribed: boolean;
  limitId: string | undefined;
  /** 按窗口时长（分钟）分开存，不按格子：格子里放的是哪个窗口每次都可能不同。 */
  readonly windows: Map<number, Window>;
  /** 每一格最近一次放的是哪个时长的窗口：通知里不带时长时据它认窗口。 */
  readonly slots: Partial<Record<Slot, number>>;
  capturedAt: number;
  /** 产生（或最近更新）它的进程代；一次性读取进程没有。 */
  origin: object | undefined;
}

function finite(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function positive(value: unknown): number | undefined {
  const number = finite(value);
  return number !== undefined && number > 0 ? number : undefined;
}

/**
 * 把一格（`RateLimitWindow`）合并进视图：只与**同时长**的旧窗口逐字段合并；该时长还没有窗口就只用
 * 给出的字段新建。格子不带时长时按这一格上次放的窗口认。
 */
function mergeSlot(limits: Limits, slot: Slot, raw: unknown): void {
  if (typeof raw !== 'object' || raw === null) {
    // 缺席与 null 都不清空旧值（滚动更新里可空字段缺席是常态）。
    return;
  }
  const given = raw as Record<string, unknown>;
  const minutes = positive(given.windowDurationMins) ?? limits.slots[slot];
  if (minutes === undefined) {
    return;
  }
  limits.slots[slot] = minutes;
  const old = limits.windows.get(minutes);
  const usedPercent = finite(given.usedPercent) ?? old?.usedPercent;
  const resetsAt = positive(given.resetsAt) ?? old?.resetsAt;
  if (usedPercent !== undefined) {
    limits.windows.set(minutes, { usedPercent, ...(resetsAt === undefined ? {} : { resetsAt }) });
  }
}

function limitsOf(reading: CodexQuotaReading, now: number, origin: object | undefined): Limits {
  const limits: Limits = {
    subscribed: reading.subscribed,
    limitId: undefined,
    windows: new Map(),
    slots: {},
    capturedAt: now,
    origin,
  };
  if (!reading.subscribed) {
    return limits;
  }
  const snapshot = record(reading.rateLimits);
  limits.limitId = typeof snapshot.limitId === 'string' ? snapshot.limitId : undefined;
  for (const slot of SLOTS) {
    const raw = record(snapshot[slot]);
    if (
      positive(raw.windowDurationMins) === WEEK_MINUTES &&
      finite(raw.usedPercent) === undefined
    ) {
      throw new Error('周额度没有数值。');
    }
    mergeSlot(limits, slot, snapshot[slot]);
  }
  return limits;
}

export interface CodexQuotaOptions {
  /** 与该引擎模型行的 `sourceId` 同一键空间。 */
  readonly sourceId: string;
  readonly now: () => number;
  /**
   * 一次主动读取：有常驻进程就在它上面读（交回产生它的那一代），没有就起一次只读额度的进程。
   * 失败即抛出。
   */
  readonly read: () => Promise<{ readonly reading: CodexQuotaReading; readonly origin?: object }>;
}

export class CodexQuota implements CodexAccountObserver {
  private limits: Limits | undefined;
  private failed = false;
  private detached = false;
  private attemptedAt: number | undefined;
  private reading: Promise<void> | undefined;

  public constructor(private readonly options: CodexQuotaOptions) {}

  /** 稀疏滚动更新：只合并给出的字段；还没有订阅快照、或是别的限额桶，就不合并。 */
  public rateLimits(origin: object, params: Record<string, unknown>): void {
    const limits = this.limits;
    const update = record(params.rateLimits);
    if (limits === undefined || !limits.subscribed || Object.keys(update).length === 0) {
      return;
    }
    const limitId = typeof update.limitId === 'string' ? update.limitId : undefined;
    if (limitId !== undefined && limits.limitId !== undefined && limitId !== limits.limitId) {
      return;
    }
    for (const slot of SLOTS) {
      mergeSlot(limits, slot, update[slot]);
    }
    limits.limitId ??= limitId;
    limits.capturedAt = this.options.now();
    limits.origin = origin;
    this.detached = false;
    this.failed = false;
  }

  public retired(origin: object): void {
    if (this.limits?.origin === origin) {
      this.detached = true;
    }
  }

  /**
   * 用量上限的恢复时刻：所有已耗尽窗口（用量 ≥ 100%）里最晚的重置时刻（毫秒）。不能只看周窗口——
   * 5 小时窗口用尽而周额度有余时，那会说成几天后恢复。
   */
  public exhaustedResetsAt(): number | undefined {
    const resets = [...(this.limits?.windows.values() ?? [])]
      .filter((window) => window.usedPercent >= 100 && window.resetsAt !== undefined)
      .map((window) => window.resetsAt! * 1000);
    return resets.length === 0 ? undefined : Math.max(...resets);
  }

  /** 读数晚于 `since`、来自活着的宿主、且没有任何窗口耗尽。 */
  public recoveredSince(since: number): boolean {
    const limits = this.freshSince(since);
    return (
      limits !== undefined &&
      [...limits.windows.values()].every((window) => window.usedPercent < 100)
    );
  }

  /** 晚于 `since` 且来自活着的宿主、读取没失败的那份读数；不满足即没有可信读数。 */
  private freshSince(since: number): Limits | undefined {
    const limits = this.limits;
    const trusted = !this.failed && !this.detached;
    return trusted && limits !== undefined && limits.capturedAt > since ? limits : undefined;
  }

  /** 平台来问（菜单打开、摘要出现、回合结算后）：到期才读，否则给当前判定。 */
  public async snapshot(): Promise<PluginSourceQuotaSnapshot> {
    const now = this.options.now();
    if (this.reading !== undefined) {
      await this.reading;
    } else if (
      this.attemptedAt === undefined ||
      now - this.attemptedAt >= CODEX_QUOTA_MIN_INTERVAL_MS
    ) {
      this.reading = this.read().finally(() => {
        this.reading = undefined;
      });
      await this.reading;
    }
    return this.current();
  }

  private async read(): Promise<void> {
    const now = this.options.now();
    this.attemptedAt = now;
    try {
      const { reading, origin } = await withReadTimeout(this.options.read());
      this.limits = limitsOf(reading, now, origin);
      this.failed = false;
      this.detached = false;
    } catch {
      this.failed = true;
    }
  }

  private current(): PluginSourceQuotaSnapshot {
    const { sourceId } = this.options;
    const limits = this.limits;
    const week = limits?.windows.get(WEEK_MINUTES);
    if (limits === undefined || (this.failed && week === undefined)) {
      return { sourceId, state: 'unavailable' };
    }
    if (!limits.subscribed || week === undefined) {
      return { sourceId, state: 'not-subscription', capturedAt: limits.capturedAt };
    }
    const resetsAt = week.resetsAt === undefined ? undefined : week.resetsAt * 1000;
    const times = {
      ...(resetsAt === undefined ? {} : { resetsAt }),
      capturedAt: limits.capturedAt,
    };
    // 「重置时刻已过」只由平台判（effectiveQuota），这里只报平台不知道的失效：读取失败、宿主断开。
    if (this.failed || this.detached) {
      return { sourceId, state: 'stale', ...times };
    }
    return {
      sourceId,
      state: 'available',
      window: 'week',
      remainingPercent: Math.floor(Math.min(100, Math.max(0, 100 - week.usedPercent))),
      ...times,
    };
  }
}
