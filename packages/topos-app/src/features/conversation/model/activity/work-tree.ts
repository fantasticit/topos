/**
 * 界面手里那棵**工作项树**：工作项增量帧的完整折叠，按会话分开存。
 *
 * **过渡模块，C6 删除**（硬切 C4）：转录卡、活动面板与检视分区都已改由工作项插件自己出
 * 描述符 / 界面；这棵树只剩团队活动面板在读，线上类型与合并语义经 `@topos/plugin-work/wire`
 * 过渡窄入口取得。
 *
 * ## 为什么它不能由 `TranscriptState.rows` 顶替
 *
 * `transcript-work.ts` 的 `resetRows` 明写「没见过的项不建行」，理由记在那里且**继续
 * 成立**（否则「新的对话里展示着别处没做完的任务」）。那条纪律对转录是对的——转录讲
 * 当时——但它同时让 `rows` 不是工作项树的全集：基线帧里那些跨会话的工作区级项一条不少
 * 地到过界面，却一行都不建。
 *
 * 于是拿 `rows` 去**断言事实**就会错：算「n/m 完成」分母缺项，画依赖图出悬空边。而
 * 长运行与跨会话正是活动面板存在的全部理由。两处因此分工（`design.md` D5/D6）：
 * **转录讲当时，这棵树讲现在**，各自完整，互不顶替。
 *
 * ## 三条纪律
 *
 *  1. **纯派生、只读。** 这是帧的折叠，不是第二份状态：没有任何一处写回，也不另订阅
 *     一遍帧（与 `active-dock.ts` 那条「内容是派生」同源）。
 *  2. **合并语义只有一份**——直接用协议自己的接收半边 `applyWorkDelta`
 *     （工作项插件的 `./wire`）。那份文件的头一段就写着它为什么只有一份：每个消费者
 *     自己写一份 diff/apply，「未提及」不等于「被删除」这类语义就会长出几份互不相同的
 *     解释。这里再手写一遍 upsert，正是它点名要防的事。
 *  3. **失步不清空。** 见 `foldWorkFrame`。
 */
import { type ServerFrame } from '@topos/core/protocol';
import {
  WORK_DELTA_EVENT,
  applyWorkDelta,
  type WorkDeltaEvent,
  type WorkItemView,
} from '@topos/plugin-work/wire';

/**
 * 每条会话一棵树。**与 `LiveState.transcripts` 同一个键空间**：切会话时换一份，
 * 会话之间不串味这件事因此不靠"记得清空"，靠按标识分开天然成立。
 */
export type WorkTrees = Readonly<Record<string, readonly WorkItemView[]>>;

export function emptyWorkTrees(): WorkTrees {
  return {};
}

/**
 * 收一帧，折进对应会话那棵树；不是工作项增量的帧**原样返回同一个引用**
 * （绝大多数帧都不是，这条让它们连一次对象复制都不用付）。
 *
 * **调用方必须先过去重那道闸**（`TranscriptState.seen`）：协议的接收半边刻意
 * **不幂等**——对一个已有的项再来一次 `added` 是"两端对不上"的硬证据，它会报失步。
 * 而断线重连后服务端把已发过的帧再送一遍是常态，不去重的话一次正常的重连就会把一棵
 * 好端端的树判成失步。
 *
 * **失步时留住手里那份，不清空。** 界面这一侧没有"要一份基线"的请求通道（工作项面上
 * 只有增量帧），能做的只有等下一帧基线来对齐；把树清掉等于把一屏真实的进度换成一屏
 * 空白，那比过期更糟。这与 `live-state.ts` 的 `serverFrameOf` 同一条处置：解不出来的
 * 东西不静默吞掉，在控制台留一行——这一层没有事件出口，也不该为此新造一个。
 */
export function foldWorkFrame(trees: WorkTrees, sessionId: string, frame: ServerFrame): WorkTrees {
  if (
    frame.kind !== 'event' ||
    frame.event.type !== '$unknown' ||
    frame.event.unknownType !== WORK_DELTA_EVENT
  ) {
    return trees;
  }
  const current = trees[sessionId] ?? [];
  const applied = applyWorkDelta(current, frame.event.payload as WorkDeltaEvent);
  if (!applied.ok) {
    // eslint-disable-next-line no-console
    console.warn(
      `[topos] 工作项增量与本端对不上（${applied.reason}：${applied.id}），保留现有的一份。`,
    );
    return trees;
  }
  return { ...trees, [sessionId]: applied.items };
}
