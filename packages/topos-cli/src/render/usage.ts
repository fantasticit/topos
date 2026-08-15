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
  /** 占窗口的百分比。**窗口或合计任一缺省时它就缺省**。 */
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
  return {
    used,
    inputTokens: usage.inputTokens,
    cacheReadTokens: usage.cacheReadTokens,
    window,
    percent: used === undefined || window === undefined ? undefined : (used / window) * 100,
  };
}

/** 千分位。终端里一串七位数字不加分隔，人是读不出量级的。 */
export function groupDigits(value: number): string {
  return String(Math.trunc(value)).replace(/\B(?=(\d{3})+(?!\d))/gu, ',');
}

/**
 * 状态栏上的那一段。三种形态各自对应一种"我们知道多少"：
 *
 *  - 口径与窗口都有 → `12,345/200,000 token（6.2%）`
 *  - 只有口径 → `12,345 token`（**没有百分比**）
 *  - 连口径都没有 → `入 12,345 · 缓存读 98,765（口径未声明）`
 */
export function formatContextUsage(usage: ContextUsage): string {
  if (usage.used === undefined) {
    return (
      `入 ${groupDigits(usage.inputTokens)} · 缓存读 ${groupDigits(usage.cacheReadTokens)}` +
      '（口径未声明）'
    );
  }
  if (usage.percent === undefined || usage.window === undefined) {
    return `${groupDigits(usage.used)} token`;
  }
  return (
    `${groupDigits(usage.used)}/${groupDigits(usage.window)} token` +
    `（${usage.percent.toFixed(1)}%）`
  );
}
