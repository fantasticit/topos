/**
 * OpenAI 形状的用量：字段名、分布位置与跨事件合并（design D3 第五条差异）。
 *
 * 三处与旧形状不同，每一处都能独立造成一次静默的成本错账：
 *
 *  1. **命名不同**：`prompt_tokens` / `completion_tokens`，而不是 `input_tokens` /
 *     `output_tokens`。
 *  2. **位置不同**：缓存两项藏在 `prompt_tokens_details` 里，比顶层深一层。
 *  3. **到达时机不同**：流式下用量只在**最后一条**分块出现（且那条分块的 `choices`
 *     是空数组），部分端点则每条分块都带一份、输出量随生成逐步长大。因此合并规则是
 *     **后到的覆盖它给了的字段**——只认第一条会把一次真实生成记成零输出，
 *     那看起来像一次免费调用。
 *
 * ## 缓存量的口径：本文件唯一要靠推断的地方
 *
 * OpenAI 的口径是 `cached_tokens` **计在** `prompt_tokens` 之内（前者是后者的子集），
 * 而本包的四项用量要求互不重叠——`cacheRead` 与 `input` 计价不同，重叠就无法归因。
 * 因此默认做减法。但兼容端点未必照此口径：实测某端点在另一条兼容路径上把命中的前缀
 * 从输入量里**移走**（4088/0 → 120/3968，两行相加都是 4088）。
 *
 * 两种口径都合理，**猜错就是整份账单错一个数量级**，所以口径首先是个显式选项。
 * 但当数据自相矛盾（命中量大于输入量）时，此前的处置是报错——那等于让一次**已经
 * 答完**的运行死在记账上，而在长稳定前缀下「命中量超过新增部分」是常态，不是边角。
 *
 * 现在的处置是**推断 + 留痕**：命中量大于输入量时按「命中量记在输入量之外」记账——
 * 那是**唯一不产生负数的解释**——并把 `cacheScopeInferred` 标出来，
 * 同时对宿主说一次「这是推断的，请显式声明口径」。区分能力靠留痕，不靠拒绝服务：
 * 声明过的口径与推断出来的口径在观测里一眼可分，而拒绝服务只会让人拿不到任何数。
 */
import type { ModelUsage } from '../types.js';
import {
  normalizeTransportUsage,
  type FillNoticeGate,
  type OnceNoticeGate,
  type UsageField,
} from '../usage.js';

/** 端点线上的字段名。嵌套的那两项用点号写全，位置本身就是要记录的事实。 */
export const OPENAI_USAGE_WIRE_NAMES = {
  inputTokens: 'prompt_tokens',
  outputTokens: 'completion_tokens',
  cacheReadTokens: 'prompt_tokens_details.cached_tokens',
  cacheWriteTokens: 'prompt_tokens_details.cache_write_tokens',
} as const satisfies Readonly<Record<UsageField, string>>;

/**
 * Responses 接口的用量字段名。口径与 chat completions 相同：缓存命中量计在输入量之内，
 * 输出量已含推理 token。名字不同，所以 `reported` 要按这张表如实报。
 */
export const RESPONSES_USAGE_WIRE_NAMES = {
  inputTokens: 'input_tokens',
  outputTokens: 'output_tokens',
  cacheReadTokens: 'input_tokens_details.cached_tokens',
  cacheWriteTokens: 'input_tokens_details.cache_write_tokens',
} as const satisfies Readonly<Record<UsageField, string>>;

/**
 * 传输层实例持有的两道提醒闸门。
 *
 * 两条提醒说的都是**关于这个端点**的一句话（「它不回传缓存写入量」「它的缓存口径与
 * 默认口径相反」），因此说一遍就够了；挂在每次调用上，用户会在每一轮看到同一句话。
 */
export interface TransportGates {
  readonly fill: FillNoticeGate;
  readonly cacheScope: OnceNoticeGate;
}

/** 非流式解析需要的那两项传输层选项：缓存口径声明与用量观察出口。 */
export interface UsageReportOptions {
  readonly cachedTokensIncludedInPrompt?: boolean | undefined;
  readonly onUsage?: ((observation: UsageObservation) => void) | undefined;
}

/**
 * Responses 的用量 → merger 认识的形状。
 *
 * 只搬端点**确实给了**的字段，缺的继续缺，补零与提醒仍归 `normalizeTransportUsage`。
 */
export function responsesUsageOf(raw: unknown): Record<string, unknown> {
  const usage = recordOf(raw);
  const details = recordOf(usage.input_tokens_details);
  const promptDetails: Record<string, unknown> = {};
  if (typeof details.cached_tokens === 'number') {
    promptDetails.cached_tokens = details.cached_tokens;
  }
  if (typeof details.cache_write_tokens === 'number') {
    promptDetails.cache_write_tokens = details.cache_write_tokens;
  }
  return {
    ...(typeof usage.input_tokens === 'number' ? { prompt_tokens: usage.input_tokens } : {}),
    ...(typeof usage.output_tokens === 'number' ? { completion_tokens: usage.output_tokens } : {}),
    ...(Object.keys(promptDetails).length === 0 ? {} : { prompt_tokens_details: promptDetails }),
  };
}

export interface UsageObservation {
  readonly usage: ModelUsage;
  /**
   * 本次被补零的字段，一个不多一个不少。**空数组与非空数组含义不同**：
   * 空表示四项都是端点亲口说的，非空表示其中几项是我们填的，成本无从归因。
   */
  readonly filled: readonly UsageField[];
  /** 端点原样回传的线上字段名，用来回答「它到底给了哪几项」。 */
  readonly reported: readonly string[];
  /**
   * 本次的缓存口径是**我们推断的**，不是任何人说的。
   *
   * 只有一种情形会置位：端点报的命中量大于输入量，与默认口径「命中量计在输入量之内」
   * 直接矛盾，于是按唯一不产生负数的解释（命中量在输入量之外）记账。
   *
   * **缺省与置位含义不同**，正如 `filled`：缺省表示这次记账的口径来自部署方的显式
   * 声明或未被数据推翻的默认口径；置位表示输入量这一项的口径是推出来的，
   * 若推错，这次的输入量与命中量之间会差一整段前缀。
   */
  readonly cacheScopeInferred?: true;
}

export interface UsageMergerOptions {
  /**
   * 缓存命中量是否计在 `prompt_tokens` 之内。缺省 `true`（OpenAI 官方口径）。
   *
   * 置 `false` 表示该端点把命中的前缀从输入量里移走了，此时不再做减法。
   * 这是**对具体端点的具体判断**，不是模板。
   *
   * 不给它也跑得动：默认口径若被数据推翻（命中量大于输入量），本层会按唯一不产生
   * 负数的解释记账并标记为推断（`cacheScopeInferred`）。**声明省掉的是推断，不是记账**。
   */
  readonly cachedTokensIncludedInPrompt?: boolean | undefined;
  /** `reported` 用的线上字段名表。缺省为 chat completions 的那一份。 */
  readonly wireNames?: Readonly<Record<UsageField, string>> | undefined;
}

export interface UsageMerger {
  /** 合并一条事件里的用量。给了哪几项就记哪几项，没给的沿用先前的值。 */
  merge(raw: unknown): void;
  /** 归一成四项用量，并如实回报补了哪几项、端点报了哪几项。 */
  observe(): UsageObservation;
}

function numberAt(source: Record<string, unknown>, key: string): number | undefined {
  const value = source[key];
  return typeof value === 'number' ? value : undefined;
}

function recordOf(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

/** 端点侧的四项原始计数，缺失即 `undefined`——**与「给了 0」是两回事**。 */
interface RawCounts {
  prompt?: number;
  completion?: number;
  cached?: number;
  cacheWrite?: number;
}

export function createUsageMerger(options: UsageMergerOptions = {}): UsageMerger {
  const counts: RawCounts = {};
  const reported = new Set<string>();
  const wireNames = options.wireNames ?? OPENAI_USAGE_WIRE_NAMES;

  const take = (
    field: UsageField,
    key: keyof RawCounts,
    source: Record<string, unknown>,
    wireKey: string,
  ): void => {
    const value = numberAt(source, wireKey);
    if (value === undefined) {
      return;
    }
    counts[key] = value;
    reported.add(wireNames[field]);
  };

  return {
    merge(raw: unknown): void {
      const usage = recordOf(raw);
      const details = recordOf(usage.prompt_tokens_details);
      take('inputTokens', 'prompt', usage, 'prompt_tokens');
      take('outputTokens', 'completion', usage, 'completion_tokens');
      take('cacheReadTokens', 'cached', details, 'cached_tokens');
      take('cacheWriteTokens', 'cacheWrite', details, 'cache_write_tokens');
    },

    observe(): UsageObservation {
      const scoped = mapCounts(counts, options.cachedTokensIncludedInPrompt !== false);
      const normalized = normalizeTransportUsage({ raw: scoped.mapped });
      return {
        ...normalized,
        reported: [...reported].sort(),
        ...(scoped.inferred ? { cacheScopeInferred: true as const } : {}),
      };
    },
  };
}

/** 一次映射的产物：字段本身，以及输入量的口径是不是推出来的。 */
interface ScopedCounts {
  readonly mapped: Record<string, unknown>;
  readonly inferred: boolean;
}

/**
 * 端点计数 → 本包的四项字段名。
 *
 * 只映射端点**确实给了**的字段：没给的留空，交给 `normalizeTransportUsage` 补零并
 * 记进 `filled`。这里顺手补一个零，那一项就再也无法与「端点报的 0」区分开——
 * 补零只许发生在归一那一处，理由全在 `usage.ts` 的文件头。
 */
function mapCounts(counts: RawCounts, cachedInPrompt: boolean): ScopedCounts {
  const mapped: Record<string, unknown> = {};
  if (counts.completion !== undefined) {
    mapped.outputTokens = counts.completion;
  }
  if (counts.cached !== undefined) {
    mapped.cacheReadTokens = counts.cached;
  }
  if (counts.cacheWrite !== undefined) {
    mapped.cacheWriteTokens = counts.cacheWrite;
  }
  if (counts.prompt === undefined) {
    return { mapped, inferred: false };
  }
  const input = inputTokensOf(counts.prompt, counts.cached, cachedInPrompt);
  mapped.inputTokens = input.inputTokens;
  return { mapped, inferred: input.inferred };
}

/**
 * 输入量：按当前口径决定减不减命中量。
 *
 * **命中量大于输入量时不再报错**。那条路会让一次已经答完的运行死在记账上，而它在
 * 长稳定前缀下是常态：只要命中量超过新增的那一小段就必然发生。此时唯一不产生负数的
 * 解释是「该端点把命中量记在输入量之外」，于是按它记账，并把这次是推断的事实
 * 一路带到 `UsageObservation.cacheScopeInferred`——**推断可以，不留痕不行**。
 *
 * 相等（`cached === prompt`）不算矛盾：那是整条前缀全部命中、新增部分为零，
 * 减法得 0，两种口径给出的输入量恰好一致，没有可推断的东西。
 */
function inputTokensOf(
  prompt: number,
  cached: number | undefined,
  cachedInPrompt: boolean,
): { readonly inputTokens: number; readonly inferred: boolean } {
  if (!cachedInPrompt || cached === undefined) {
    return { inputTokens: prompt, inferred: false };
  }
  if (cached > prompt) {
    return { inputTokens: prompt, inferred: true };
  }
  return { inputTokens: prompt - cached, inferred: false };
}
