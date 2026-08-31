/**
 * 帧流 → 视图事件流，中间夹一个**续传游标**（tasks 3.4）。
 *
 * 断线续传的坑不在"补不上"，而在"补重了"。协议的 `resume{fromSeq}` 让服务端只补
 * 大于 `fromSeq` 的帧，但客户端**不能因此就信任对端**：
 *
 *  - 服务端可能把边界算成闭区间，于是最后一帧被送两遍；
 *  - 客户端在发出 resume 之后、收到差量之前，可能仍有在途的直播帧；
 *  - 中转方（宿主转发插件事件）重放缓冲的实现是另一份代码，另一份代码就是另一批 bug。
 *
 * 这三种情况在文本增量上的表现完全一样：**同一段话被拼了两遍**。
 * 而它看起来像模型在重复自己，不像传输出了问题——这正是它值得一道独立防线的理由。
 *
 * 防线是 `seq`：一个方向内严格递增，因此"见过的最大 seq"就是"已呈现到哪儿"。
 * 小于等于它的帧一律判重复，**不产出任何视图事件**。
 */
import type { RequestFrame, ServerFrame } from '@topos/core/protocol';
import type { KernelPluginRegistrar } from '@topos/core';

import type { PromptView, ViewEvent } from '../render/types.js';

import { admitRequest, type RequestAdmission } from './requests.js';
import { translateEvent } from './translate.js';

/**
 * 一帧的准入结论。
 *
 * `gap` 单列而不是并进 `new`：序号有洞意味着**中间有内容永远看不到了**，
 * 客户端要么发一次 resume 去补，要么至少告诉用户这里断过。
 * 悄悄接着渲染，等于把一段缺失伪装成连续——比不渲染更糟。
 */
export type FrameAdmission =
  | { readonly verdict: 'new' }
  | { readonly verdict: 'duplicate'; readonly seq: number }
  | { readonly verdict: 'gap'; readonly expected: number; readonly received: number };

export interface SessionView {
  /** 已呈现到的服务端 seq。发 `resume` 时用它当 `fromSeq`。 */
  readonly lastSeq: number;
  /** 只判准入，不产出事件。命令层要单独处理 `gap` 时用它。 */
  admit(frame: ServerFrame): FrameAdmission;
  /** 准入 + 翻译。重复帧返回空数组——已呈现的内容不再呈现第二遍。 */
  ingest(frame: ServerFrame): readonly ViewEvent[];
  /** 请求帧要靠 `id` 回指，命令层的应答通道用它（tasks 第 4 节）。 */
  readonly pendingRequestIds: readonly string[];
  /**
   * 认领一个待应答的请求：返回它的呈现形态，并把它从待应答清单里划掉。
   *
   * 认领而不是"查看"，是为了让**一个请求只被应答一次**成为结构事实：
   * 第二次认领拿到 `undefined`，重复应答因此发不出去。
   */
  claim(id: string): PromptView | undefined;
}

export interface SessionViewOptions {
  readonly eventPresentations?: KernelPluginRegistrar['eventPresentations'] | undefined;
  /** 续传起点。从中途接上时传入已有的游标。 */
  readonly fromSeq?: number;
  /** 序号有洞时的通知。**不给也不会静默**——`admit` 的返回值仍然说了实话。 */
  readonly onGap?: (gap: { expected: number; received: number }) => void;
  /**
   * 收到请求帧时的通知。**本层不发应答**——它连传输都不认识。
   *
   * 命令层据此决定：有通道就去问人，没通道就立刻回一个「不可用」。
   * 这个分岔点必须在命令层，因为"有没有应答通道"是命令层才知道的事实。
   */
  readonly onRequest?: (admission: RequestAdmission) => void;
}

export function createSessionView(options: SessionViewOptions = {}): SessionView {
  let lastSeq = options.fromSeq ?? 0;
  const pending = new Map<string, PromptView>();

  const admit = (frame: ServerFrame): FrameAdmission => {
    if (frame.seq <= lastSeq) {
      return { verdict: 'duplicate', seq: frame.seq };
    }
    const expected = lastSeq + 1;
    lastSeq = frame.seq;
    if (frame.seq === expected) {
      return { verdict: 'new' };
    }
    // 有洞：仍然接收（缺的那几帧我们造不出来），但必须说出来。
    options.onGap?.({ expected, received: frame.seq });
    return { verdict: 'gap', expected, received: frame.seq };
  };

  return {
    get lastSeq(): number {
      return lastSeq;
    },
    admit,
    ingest(frame: ServerFrame): readonly ViewEvent[] {
      if (admit(frame).verdict === 'duplicate') {
        return [];
      }
      if (frame.kind === 'request') {
        return ingestRequest(frame);
      }
      const view = translateEvent(frame.event, options.eventPresentations);
      return view === undefined ? [] : [view];
    },
    get pendingRequestIds(): readonly string[] {
      return [...pending.keys()];
    },
    claim(id: string): PromptView | undefined {
      const prompt = pending.get(id);
      pending.delete(id);
      return prompt;
    },
  };

  /**
   * 请求帧进的是**活跃面板**，不是一行输出。
   *
   * 它不像事件那样"已经发生了"——运行正卡在它上面等答复，因此它必须占据一块
   * 用户能动手的区域，而不是像通知一样滑过去。
   */
  function ingestRequest(frame: RequestFrame): readonly ViewEvent[] {
    const admission = admitRequest(frame);
    if (admission.verdict === 'prompt') {
      pending.set(frame.id, admission.prompt);
    }
    options.onRequest?.(admission);
    if (admission.verdict === 'prompt') {
      return [{ kind: 'prompt-opened', prompt: admission.prompt }];
    }
    // 不认识的请求类型：不画成一道会被按错的选择题，只留一条说明白的提示。
    return [
      {
        kind: 'note',
        level: 'warn',
        text: `收到本端不认识的请求：${admission.unknownType}，已回「不可用」`,
        code: admission.unknownType,
      },
    ];
  }
}
