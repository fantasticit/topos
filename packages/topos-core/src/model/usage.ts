/**
 * 用量归一：**缺失即补零，并如实标记补了哪几项**（design D9、tasks 7.2b）。
 *
 * 客户端那一侧的规矩仍然是死的：四项缺一即 `MODEL_USAGE_MISSING`（`result.ts` 的
 * `parseUsage`）。但现实是多数兼容端点不回传缓存读写量——如果没有这个函数，每个传输层
 * 都会各自写一行 `?? 0`，于是：
 *
 * > **「这个端点不支持缓存」与「这次真的没命中缓存」在数据上再也分不开。**
 *
 * 而这两件事的处置完全不同：前者要换端点或关掉缓存断点，后者要查前缀为什么在变。
 *
 * **区分靠的是「如实标记哪些是补的」，不是拒绝运行。** 缺项在这里一律补零，并进
 * `filled`——那份清单就是两者唯一的区分依据：`cacheReadTokens` 为 0 且不在 `filled` 里，
 * 是端点亲口说的 0；在 `filled` 里，则是我们替它填的，那一项的成本无从归因。
 * 曾经的做法是「没预先声明就抛错」，代价是配好端点的第一句话就死在记账上，
 * 而死因与用户要做的事毫无关系——**补零的清单是用来读的，不是用来拦路的**。
 *
 * **宽容只针对「没给」，不针对「给错」**：端点回了负数、小数或别的类型，照旧原样交给
 * `parseUsage` 报错。一个把 `-1` 当"未知"发出来的端点必须被看见，而不是被抹成 0。
 *
 * 补零发生时该说一声（`createFillNoticeGate` + `fillNoticeMessage`，由客户端转成
 * `notice` 事件）。提醒**每个字段只发一次**：一件事说二十遍等于没说。传输层可以把
 * 明知不回传的字段**预先声明**给闸门，那条提醒便从一开始就不出现——`fill` 类的配置
 * 项如今是这个意思：「我知道这个端点不回传这几项，别再提醒我」。
 *
 * ## 实测记录（本仓库，2026-08-14）
 *
 * 某 Anthropic 兼容端点，**同一份请求连发两次**，请求里从未发过任何 `cache_control`：
 *
 * | | `input_tokens` | `cache_read` | `cache_write` |
 * |---|---|---|---|
 * | 第一次 | 4088 | 0 | 0 |
 * | 第二次 | 120 | 3968 | 0 |
 *
 * 两行相加都是 4088：**命中的前缀是从 `input_tokens` 里移出去的，不是额外加上的**。
 * 把 `input_tokens` 当成「这次读了多少上下文」会在命中时低估一个数量级。
 * `cache_creation_input_tokens` 两次都是 0——该端点不报缓存写入量。
 *
 * 结论：这个端点**四项都回**，因此重放它时 `filled` 必须是空的——首次为 0 是因为当时
 * 还没有可读的缓存，**不是"不支持"**。两者的区别正是 `filled` 存在的理由：同一个 0，
 * 一个来自端点，一个来自我们。
 *
 * **未验证的部分照实说**：缓存在端点侧自行发生（我们没要求过），至于它的命中条件、
 * 有效期与最小前缀长度，本仓库没有系统验证过，不要据此做容量规划。
 * 录制见 `test/integration/fixtures/endpoint/anthropic-compat-cache-hit.json`。
 */
import { parseUsage } from './result.js';
import { MODEL_USAGE_FIELDS, type ModelUsage, type UsageField } from './types.js';

export type { UsageField };

/** 缓存两项。绝大多数「端点不回传」的情形都落在这里，单独成常量省得各家自己拼。 */
export const CACHE_USAGE_FIELDS: readonly UsageField[] = Object.freeze([
  'cacheReadTokens',
  'cacheWriteTokens',
]);

export interface NormalizeUsageInput {
  /**
   * 已经映射到本包字段名的原始用量。映射（`input_tokens` → `inputTokens`）是传输层
   * 的活儿：那是端点方言，本函数不认识任何端点。
   */
  readonly raw: Readonly<Record<string, unknown>> | undefined;
}

export interface NormalizedUsage {
  readonly usage: ModelUsage;
  /**
   * 本次被补零的字段，**一个不多一个不少**。
   *
   * 它是「端点不支持」与「这次真是 0」唯一的区分依据，因此不许出于任何理由省略或
   * 添油加醋——包括「反正声明过了」：声明省掉的是提醒，不是这份记录。
   */
  readonly filled: readonly UsageField[];
}

function isMissing(value: unknown): boolean {
  // 线上 JSON 里 `null` 就是「没给」的写法，与字段压根不存在同义。
  return value === undefined || value === null;
}

/**
 * 归一一次端点用量。
 *
 * 校验一行都不在这里重写——补完之后交给 `parseUsage`，它是四项必填这条规矩的
 * 唯一实现。两份校验必然漂移，而漂移的表现是「某个传输层能把非法用量送进账单」。
 */
export function normalizeTransportUsage(input: NormalizeUsageInput): NormalizedUsage {
  const raw = input.raw ?? {};
  const filled: UsageField[] = [];
  const draft: Record<string, unknown> = {};

  for (const field of MODEL_USAGE_FIELDS) {
    const value = raw[field];
    if (isMissing(value)) {
      draft[field] = 0;
      filled.push(field);
      continue;
    }
    // 给了就原样往下传：负数、小数、字符串都由 `parseUsage` 拒绝。
    // 在这里"顺手"把它们也当成缺失，等于替一个正在乱报数的端点圆场。
    draft[field] = value;
  }

  return { usage: parseUsage(draft), filled };
}

/**
 * 补零提醒的闸门：**同一个字段只说一次**。
 *
 * 持有它的应当是**传输层实例**而不是某一次调用——「这个端点不回传缓存写入量」是关于
 * 端点的一句话，一个端点说一遍就够了。挂在每次调用上，用户会在每一轮看到同一句提醒；
 * 而刷屏的提醒与没有提醒的效果一样：都不会被读。
 */
export interface FillNoticeGate {
  /** 交出本次**尚未提醒过**的补零字段，并把它们记为已说。 */
  take(filled: readonly UsageField[]): readonly UsageField[];
}

/**
 * 造一个提醒闸门。
 *
 * `declared` 是部署方**预先声明**「这个端点就是不回传这几项」的清单：它只是把这些字段
 * 一开始就记成"已经说过了"，因此提醒从不出现。**它不影响 `filled`**——声明省掉的是
 * 提醒，不是记录，否则声明本身就成了一次静默补零。
 */
export function createFillNoticeGate(declared: readonly UsageField[] = []): FillNoticeGate {
  const said = new Set<UsageField>(declared);
  return {
    take(filled: readonly UsageField[]): readonly UsageField[] {
      const fresh = filled.filter((field) => !said.has(field));
      for (const field of fresh) {
        said.add(field);
      }
      return fresh;
    },
  };
}

/**
 * 「只说一次」的闸门，用于**没有字段可分**的那类提醒（如缓存口径是推断出来的）。
 *
 * 与 `FillNoticeGate` 同一条规矩、同一个归属：持有它的是**传输层实例**，
 * 因为「这个端点的缓存口径与默认口径相反」也是关于端点的一句话，说一遍就够了。
 */
export interface OnceNoticeGate {
  /** 头一次调用返回 `true`，此后恒为 `false`。 */
  take(): boolean;
}

export function createOnceNoticeGate(): OnceNoticeGate {
  let said = false;
  return {
    take(): boolean {
      if (said) {
        return false;
      }
      said = true;
      return true;
    },
  };
}

/**
 * 缓存口径被推断时的提醒正文。
 *
 * 与补零提醒同一套要求：**推断了什么**、**这意味着什么**、**怎么让它不再出现**。
 * 数字必须原样带上——「命中量比输入量还大」这件事本身就是判断口径的全部证据。
 */
export function cacheScopeNoticeMessage(input: {
  readonly inputTokens: number;
  readonly cacheReadTokens: number;
}): string {
  return (
    `端点报的缓存命中量（${input.cacheReadTokens}）大于输入量（${input.inputTokens}），` +
    '与默认口径「命中量计在输入量之内」矛盾。本次按唯一不产生负数的解释记账：' +
    '命中量记在输入量之外，输入量不再做减法（用量的 cacheScopeInferred 已标出这是推断）。' +
    '两种口径在真实端点上都存在，猜错会让整份账单错一个数量级：确认该端点的口径后，' +
    '把 cachedTokensIncludedInPrompt 显式声明给传输层，此后这一项就不再是推断的。' +
    '同一个端点只提醒这一次。'
  );
}

/**
 * 提醒的正文。
 *
 * 三件事必须都说到：**补了哪几项**、**这意味着什么**、**怎么让它不再出现**。
 * 只说前一半，读到的人只会当它是一句噪音。
 */
export function fillNoticeMessage(fields: readonly UsageField[]): string {
  return (
    `端点没有回传用量里的 ${fields.join('、')}，本次按 0 记账（用量的 filled 已如实标出）。` +
    '这几项的成本从此无法归因：0 既可能是「这个端点不支持」，也可能是「这次真的没发生」，' +
    '两者在数据上分不开。确认该端点确实不回传它们之后，把这几项声明给传输层' +
    '（`fillUsage`），提醒即不再出现；若它本该回传，那是端点或网关那一侧的问题。' +
    '同一字段只提醒这一次。'
  );
}
