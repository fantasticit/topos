/**
 * 事前用量估算（`topos-context` 的「上下文临近上限时提醒」）。
 *
 * **它与 `model/overflow.ts` 是两件事，不许混。** 那边是**事后**：请求已经被端点拒了，
 * 按错误措辞认出「撞墙了」，据此裁剪历史再试一次。这边是**事前**：请求还没发，
 * 靠本地算一个估计值，让宿主有机会在撞墙之前压缩或者问用户。两条路都要留着——
 * 事前估不准（见下），事后又已经赔了一次往返和一次超时。
 *
 * ## 为什么只能是估计
 *
 * 精确的 token 数只有端点的分词器知道，而分词器：既不随响应回传（用量字段是**事后**
 * 的，且各家口径不一），也没有一个可离线复现的实现能覆盖我们支持的全部兼容端点。
 * 在本地跑一份 BPE 是另一种谎言——分词表随模型版本换，装错一份的后果是**估得很准地错**。
 *
 * 于是本模块的全部承诺只有两条：
 *
 *  1. **量级正确**（同一数量级，能支撑「快满了」这个判断）；
 *  2. **方向保守**（宁可高估）。低估是唯一危险的方向：它让宿主以为还有余量，
 *     于是不压缩、照发，然后在真正的那一步撞墙——而那一步往往正是最贵的一次。
 *
 * 「这是估计」因此写进了函数名与返回类型（`estimateContextTokens` → `TokenEstimate`
 * 的 `estimatedTokens`），不是只写在注释里：注释拦不住任何人拿它去做减法算余量。
 *
 * ## 系数从哪来
 *
 * 三个系数，每个都给得出出处，不是拍脑袋的魔数：
 *
 *  - **ASCII 每 4 字符约 1 token**：BPE 在英文语料上的公开经验值（OpenAI 的分词说明
 *    与各家 SDK 的粗估函数都用这个比值）。
 *  - **非 ASCII 每字符约 1.5 token**：CJK 在 UTF-8 下每字 3 字节，而中英混合词表对
 *    汉字的合并程度远低于英文，实测各家分词器落在每字 1～2 token；取上半区的 1.5
 *    是**有意偏高**——低估才是危险方向。
 *  - **附件按 base64 折算**：二进制进模型请求要先 base64（体积 ×4/3），得到的是一串
 *    高熵 ASCII，BPE 对它几乎压不动，按每 3 字符 1 token 折算。两个系数分开写，
 *    是为了让读的人看得出这个数是**推导出来的**而不是选出来的。
 *
 * 每条消息另计一份固定开销（角色标记、分隔符），公开的聊天格式计数示例给的是每条
 * 3～4 个 token，同样取上界。
 */
import type { ModelContentBlock, ModelRole } from '../session/types.js';

/** ASCII 文本的折算：每这么多字符约一个 token。 */
export const ASCII_CHARS_PER_TOKEN = 4;

/** 非 ASCII（CJK 为主）文本的折算：每个字符约这么多 token。 */
export const TOKENS_PER_WIDE_CHAR = 1.5;

/** 每条消息的固定开销：角色标记与分隔符，与内容无关。 */
export const MESSAGE_OVERHEAD_TOKENS = 4;

/** 二进制经 base64 编码后的体积膨胀比。 */
export const BASE64_EXPANSION = 4 / 3;

/** base64 文本的折算：高熵字符串，BPE 压不动。 */
export const BASE64_CHARS_PER_TOKEN = 3;

/**
 * 估算的输入：**只要 role 与 content，不要出身戳**。
 *
 * 刻意不写成 `ModelMessage`：估算不读取也不产出模型历史，要求调用方提供一条盖过戳的
 * 消息，等于逼「还没落进日志的候选历史」（压缩后的结果、下一步将要追加的输入）
 * 去伪造出身戳——那正是出身戳机制要防的事。`ModelMessage` 本身满足这个形状，
 * 真实调用方一个字都不用改。
 */
export interface EstimatableMessage {
  readonly role: ModelRole;
  readonly content: readonly ModelContentBlock[];
}

/** 附件块（只用到定位符，故不依赖 `BlobBlock` 的其余字段）。 */
export interface BlobSizeQuery {
  readonly locator: string;
  readonly mediaType?: string | undefined;
}

/**
 * 附件声明大小的来源。
 *
 * **估算不读对象存储**：它跑在每一步请求之前的同步路径上，一次 IO 就是给每一步加一跳
 * 延迟，而对象存储不可达时还会把这条路整个卡住。大小只能来自**已经声明过的地方**
 * （溢出时记进事件的字节数、宿主自己的附件表）。查不到就查不到，见 `unsizedBlobs`。
 */
export type DeclaredBlobBytes = (block: BlobSizeQuery) => number | undefined;

export interface EstimateOptions {
  readonly declaredBlobBytes?: DeclaredBlobBytes | undefined;
}

/**
 * 一次估算的结果。
 *
 * `unsizedBlobs` 不是装饰：有附件没数清时，`estimatedTokens` 就是一个**下界**。
 * 把这件事藏起来，宿主就会拿一个已知偏低的数去判断「还有余量」。
 */
export interface TokenEstimate {
  /** 估计的 token 数。**不是精确值**，量级正确、方向偏高。 */
  readonly estimatedTokens: number;
  /** 参与估算的消息条数。 */
  readonly messages: number;
  /** 未能取得声明大小、因而只按定位符长度计入的附件数。>0 时上面那个数是下界。 */
  readonly unsizedBlobs: number;
}

/** 按 ASCII / 非 ASCII 分桶折算一段文本。 */
function textTokens(text: string): number {
  let wide = 0;
  for (const char of text) {
    // 逐码点判断：代理对（emoji 等）按一个字符算，避免把它当成两个半字符。
    if ((char.codePointAt(0) ?? 0) > 0x7f) {
      wide += 1;
    }
  }
  const ascii = [...text].length - wide;
  return ascii / ASCII_CHARS_PER_TOKEN + wide * TOKENS_PER_WIDE_CHAR;
}

/**
 * 把工具入参折成文本。
 *
 * 序列化失败（循环引用、`BigInt`）时退回一个粗糙的长度，**绝不抛**：估算炸在这里，
 * 赔进去的是整次运行，而它本来只是想说一句"快满了"。
 */
function inputTokens(input: unknown): number {
  if (input === undefined) {
    return 0;
  }
  try {
    return textTokens(JSON.stringify(input) ?? '');
  } catch {
    return textTokens(String(input));
  }
}

function blobTokens(bytes: number): number {
  return (bytes * BASE64_EXPANSION) / BASE64_CHARS_PER_TOKEN;
}

interface Accumulator {
  tokens: number;
  unsizedBlobs: number;
}

function addBlock(block: ModelContentBlock, acc: Accumulator, options: EstimateOptions): void {
  switch (block.kind) {
    case 'text':
      acc.tokens += textTokens(block.text);
      return;
    case 'tool_use':
      acc.tokens += textTokens(block.name) + textTokens(block.callId) + inputTokens(block.input);
      return;
    case 'tool_result':
      acc.tokens += textTokens(block.callId) + textTokens(block.output);
      return;
    default: {
      // 附件：定位符本身是要进请求的，先按文本记上；大小另算。
      acc.tokens += textTokens(block.locator);
      const bytes = options.declaredBlobBytes?.(block);
      if (typeof bytes === 'number' && Number.isFinite(bytes) && bytes > 0) {
        acc.tokens += blobTokens(bytes);
        return;
      }
      acc.unsizedBlobs += 1;
    }
  }
}

/**
 * 估算一份模型历史的 token 用量。**返回的是估计，不是精确值。**
 *
 * 永不抛：它挂在每一步请求之前，任何异常都会把一次本可正常跑完的运行赔进去。
 */
export function estimateContextTokens(
  messages: readonly EstimatableMessage[],
  options: EstimateOptions = {},
): TokenEstimate {
  const acc: Accumulator = { tokens: 0, unsizedBlobs: 0 };
  for (const message of messages) {
    acc.tokens += MESSAGE_OVERHEAD_TOKENS + textTokens(message.role);
    for (const block of message.content) {
      addBlock(block, acc, options);
    }
  }
  return {
    // 向上取整：token 是整数，且这个方向与"宁可高估"一致。
    estimatedTokens: Math.ceil(acc.tokens),
    messages: messages.length,
    unsizedBlobs: acc.unsizedBlobs,
  };
}
