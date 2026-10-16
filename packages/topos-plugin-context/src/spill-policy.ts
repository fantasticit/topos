/**
 * 溢出策略：超阈的工具输出落对象库，进上下文的只有带截断标记的预览与定位符。
 *
 * **它挂在 `tools.post-execute` 上，而不是长在每个工具里**（`topos-context` 的
 * spill 规格）。P3 的做法是每个工具各自调一次渲染函数——那样有两个问题：
 *
 *  1. **漏调不会有任何地方报错。** 模型收到一段没有截断标记的文本，只会当成全部内容，
 *     然后基于半截数据做判断；这种错误在下游没有任何一层能发现。
 *  2. **卸载不掉。** 换成远程沙箱或别的存储后端时，截断策略应当整条换掉，
 *     而长在工具里的实现只能挨个改工具。
 *
 * 挂在拦截点上，两个问题同时消失：工具连"我要不要截断"这件事都不知道，
 * 截断只有一份实现，且它是可撤销的注册。
 */
import {
  StoreError,
  TOOLS_POST_EXECUTE,
  spillText,
  type BlobStore,
  type Disposer,
  type EventBus,
  type ToolCallOutcome,
} from '@topos/core';
import { truncatedHeadOf } from '@topos/core/extension';

import { BLOB_READ_TOOL_NAME } from './blob-read.js';

/**
 * 单条工具结果进上下文的字符上限（UTF-16 码元）。
 *
 * 三万是按「一条结果不该独占上下文的可观比例」定的：主流端点的窗口在十万到二十万
 * token 量级，三万字符约合数千到一万 token，一次读文件或一次构建日志落在这个量级
 * 之内，而失控的输出（`yes`、整个依赖树）会被稳稳挡在外面。
 */
export const DEFAULT_TOOL_OUTPUT_LIMIT = 30_000;

export interface SpillPolicyOptions {
  readonly bus: EventBus;
  readonly blobs: BlobStore;
  /** 缺省 `DEFAULT_TOOL_OUTPUT_LIMIT`。 */
  readonly limit?: number | undefined;
}

/** 落盘失败时贴在预览后的说明。**不静默**：丢了全文这件事模型必须知道。 */
export const SPILL_FAILED_NOTE = '[输出已截断：完整内容未能保存，无法回读]';

/**
 * 截断附注：**带工具名与入参名**。
 *
 * 「截断了、怎么回读」这句话只在这里说一遍——`70-context.md` 从前还有一段「按定位符回读」，
 * 而那一节挂在 `compaction` 标志上，自动压缩关着时整节不在，溢出却照常发生。
 * 附注与截断同生共死，是唯一与事实同条件的落点。
 *
 * **它是截断说明的唯一来源**：预览向 core 要的是不贴标记的那一刀（`marker: false` /
 * `truncatedHeadOf`），core 的 `TRUNCATION_MARKER` 只在不装本插件的调用方（作业输出）那里出现。
 */
export function spillNoteOf(bytes: number, locator: string): string {
  return `[输出已截断：完整内容共 ${bytes} 字节。用 ${BLOB_READ_TOOL_NAME} 传 locator=${locator} 分段回读]`;
}

/**
 * 超阈就落盘并把定位符**写进正文**。
 *
 * 只把定位符放进结构化字段是不够的：模型看得到的只有正文，正文里没有定位符，
 * 「完整内容可经定位符回读」这句承诺对模型就不成立。
 */
async function spillOutcome(
  outcome: ToolCallOutcome,
  blobs: BlobStore,
  limit: number,
): Promise<ToolCallOutcome> {
  const text = outcome.result.output;
  if (text.length <= limit) {
    return outcome;
  }
  try {
    const spilled = await spillText(blobs, text, { limit, marker: false });
    if (!spilled.truncated) {
      return outcome;
    }
    return {
      ...outcome,
      result: {
        ...outcome.result,
        output: `${spilled.preview}\n${spillNoteOf(spilled.bytes, spilled.locator)}`,
        // 定位符与大小要一路带进会话事件（`loop/step.ts` 的 `resultEventOf`）：
        // 只写在正文里的话，「本会话产生过哪些对象、各有多大」就得靠解析一段
        // 人类可读文案才枚举得出来——改一次措辞就当场失效，且不会有东西报错。
        locator: spilled.locator,
        bytes: spilled.bytes,
        truncated: true,
      },
    };
  } catch {
    // 落盘失败（盘满、只读卷）时**仍然截断**：放全文进上下文会把这一轮直接撑爆，
    // 而那正是本策略存在的理由。代价——全文丢了——写在正文里，不藏着。
    //
    // 这条路径上 `locator` 与 `bytes` 一并缺省：两者同生共死。留下一个查不回来的
    // 大小，只会让重放日志的人以为有东西可读，然后换来一次注定白跑的回读。
    return {
      ...outcome,
      result: {
        ...outcome.result,
        output: `${truncatedHeadOf(text, limit)}\n${SPILL_FAILED_NOTE}`,
        truncated: true,
      },
    };
  }
}

/**
 * 把溢出策略接到执行后拦截点上，返回撤销句柄。
 *
 * 阈值在**装配期**校验：一个非法阈值应当在装配时炸，而不是等到几小时后
 * 第一次超阈输出出现时才炸在一次真实运行里。
 */
export function attachSpillPolicy(options: SpillPolicyOptions): Disposer {
  const limit = options.limit ?? DEFAULT_TOOL_OUTPUT_LIMIT;
  if (!Number.isInteger(limit) || limit <= 0) {
    throw new StoreError('INVALID_ARGUMENT', `截断阈值必须是正整数，收到 ${String(limit)}`);
  }
  return options.bus.use(TOOLS_POST_EXECUTE, async (_payload, next) => {
    const outcome = await next();
    return spillOutcome(outcome, options.blobs, limit);
  });
}
