/**
 * 上下文用量：**能显示多少就显示多少，一个数都不猜**（design D5）。
 *
 * 两个不确定性各自独立，且都不许用默认值糊过去：
 *
 *  1. **窗口大小协议里没有、端点也不一定给。** 未配置时只报绝对数值，不报百分比。
 *     猜一个窗口算出来的比例比没有比例更糟——它会让人在还早的时候就开始压缩，
 *     或者在快撑爆时以为还很宽裕。
 *  2. **输入用量的口径两种都有**：某些端点报的输入量**已扣除**缓存命中部分，
 *     另一些**包含**它。拿它当"这次读了多少上下文"，在前一种口径下低估一个数量级。
 *     口径未声明时，这里干脆不给合计，只把两项原样列出来——少一个数字，
 *     好过多一个错的。
 *
 * 本模块是纯函数，不认识环境变量：口径与窗口由命令层从配置读出来传进来
 * （见 `commands/config.ts`）。
 *
 * ## 比例的分子是"最近一次请求装了多少"，不是"一共烧了多少"
 *
 * 第一版拿会话累计的输入量去除窗口。工具循环每一步都把整段历史重发一遍，累计量
 * 因此是"步数 × 历史长度"——十几步之后比例就过了百分之百，而窗口其实还空着一大半。
 * 现在比例只由 `peakInputTokens`（最近一次运行里单次请求的最大输入量，core 逐次
 * 取大、缓存命中与写入都已算进那一次）给出；累计量照旧报，但不再冒充占用。
 */
import type { RunSummary } from './types.js';

/** 输入用量的口径。**没有第三种，也没有默认值**。 */
export const USAGE_SCOPES = ['cache-included', 'cache-excluded'] as const;
export type UsageScope = (typeof USAGE_SCOPES)[number];

export interface UsageSettings {
  /** 未声明即缺省。此时 `used` 为缺省。 */
  readonly scope: UsageScope | undefined;
  /** 未配置即缺省。此时 `percent` 为缺省。 */
  readonly window: number | undefined;
}

export interface ContextUsage {
  /** 这一场对话读进去的 token 合计。**口径未声明时缺省**。 */
  readonly used: number | undefined;
  readonly inputTokens: number;
  readonly cacheReadTokens: number;
  /** 窗口大小，原样带回：状态栏要把分母也写出来，不然分子没有参照。 */
  readonly window: number | undefined;
  /** 最近一次运行里单次请求的最大输入量。**比例的分子是它**，不是 `used`。 */
  readonly occupied: number | undefined;
  /** 占窗口的百分比。**口径、窗口、单次输入量任一缺省时它就缺省**。 */
  readonly percent: number | undefined;
}

/**
 * 按声明的口径算"读进去了多少"。
 *
 * `cache-excluded`：端点报的输入量已经把缓存命中扣掉了，读进去的上下文因此是
 * 两项之和。`cache-included`：输入量本身已含缓存命中，直接用它。
 * 没声明：**不给合计**——这正是那个差一个数量级的坑。
 */
function usedTokensOf(usage: RunSummary, scope: UsageScope | undefined): number | undefined {
  if (scope === 'cache-excluded') {
    return usage.inputTokens + usage.cacheReadTokens;
  }
  return scope === 'cache-included' ? usage.inputTokens : undefined;
}

export function contextUsage(usage: RunSummary, settings: UsageSettings): ContextUsage {
  const used = usedTokensOf(usage, settings.scope);
  const window = settings.window;
  const occupied = usage.peakInputTokens;
  return {
    used,
    inputTokens: usage.inputTokens,
    cacheReadTokens: usage.cacheReadTokens,
    window,
    occupied,
    // 口径没声明时连累计都不给，比例同样不给——同一条纪律，不因分子换了就放松。
    percent:
      used === undefined || occupied === undefined || window === undefined
        ? undefined
        : (occupied / window) * 100,
  };
}

/** 千分位。终端里一串七位数字不加分隔，人是读不出量级的。 */
export function groupDigits(value: number): string {
  return String(Math.trunc(value)).replace(/\B(?=(\d{3})+(?!\d))/gu, ',');
}

/**
 * 状态栏上的那一段。三种形态各自对应一种"我们知道多少"：
 *
 *  - 口径与窗口都有 → `上下文 12,345/200,000 token（6.2%）· 累计 98,765`
 *  - 只有口径 → `12,345 token`（累计，**没有百分比**）
 *  - 连口径都没有 → `入 12,345 · 缓存读 98,765（口径未声明）`
 */
export function formatContextUsage(usage: ContextUsage): string {
  if (usage.used === undefined) {
    return (
      `入 ${groupDigits(usage.inputTokens)} · 缓存读 ${groupDigits(usage.cacheReadTokens)}` +
      '（口径未声明）'
    );
  }
  if (usage.percent === undefined || usage.window === undefined || usage.occupied === undefined) {
    return `${groupDigits(usage.used)} token`;
  }
  return (
    `上下文 ${groupDigits(usage.occupied)}/${groupDigits(usage.window)} token` +
    `（${usage.percent.toFixed(1)}%）· 累计 ${groupDigits(usage.used)}`
  );
}
