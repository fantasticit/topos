/**
 * **本端不认识的事件 → 转录里的一行。**
 *
 * 插件事件的线上类型带点号（`<插件标识>.<名字>`），core 按裁决不解释它们：
 * `isAgentEventType` 认不出即走 `$unknown` 逃生舱，载荷原样保留（`protocol/codec.ts`）。
 * 界面这一侧收到的因此是 `{ type: '$unknown', unknownType, payload }`。
 *
 * 从 `transcript-model.ts` 分出来的理由与 `transcript-member.ts` 一样：那份文件贴着
 * 有效行上限，而这一支自成一块——输入是一个逃生舱事件，输出是一行，与"行怎么归组"无关。
 *
 * ## 两条出路，一条都不许是"什么都不发生"
 *
 *  1. 事件自带**呈现描述**（`display`）→ 画一张通用卡片，插件说得出什么就画出什么。
 *  2. 给不出描述 → 退回一行通用提示，正文取它自己的 `message`；连这个都没有就摆出
 *     **它自己声明的类型**。这是「认不出的原样显示」那条既有纪律（工具名、状态枚举、
 *     受阻分类都这么办）：一串给模型看的标识不好看，但用户至少还能拿它去搜。
 *
 * 此前这两种都落进同一个兜底分支：正文为空、随后被 `rowHasSurface` 滤掉——装了插件、
 * 它发了事件、屏幕上一个字都没有，而没有任何一处会报错。
 */
import { parsePluginEventType } from '@topos/plugin-contract';

import { insertRow } from './transcript-rows.js';
import { applyNamespaced } from './transcript-namespaced.js';
import { type GuiRow, type TranscriptState } from './transcript-types.js';
import { PRESENTATION_FIELD, presentationOf } from '../../../../shared/lib/presentation.js';
import { applyExternalMessage } from './transcript-external-message.js';

function recordOf(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return {};
  }
  return value as Record<string, unknown>;
}

function stringOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

/**
 * 本体最多占多少字符。
 *
 * 一条大得离谱的事件会把整屏正文挤没——那时它不再是"多给了点线索"，而是把别的内容
 * 全赶出了屏幕。**一千五百字符足够看清一个事件的形状**，再多的部分对定位没有边际
 * 收益；而截断提示会把真实长度说出来，谁要看全的还有别的路。
 *
 * 这个数**比第一版小了一多半**，理由是它还得当 `error` 级那张 `Alert` 的标题
 * （`AppTranscript.tsx` 的 `NoticeRow`）——四千字符的标题就是那份文件自己点过名的
 * "几条提示把整屏正文挤没"，只不过这次挤屏的是我们自己。
 *
 * **本仓没有哪个生产者会发出几百 KB 的载荷**（三个 `extensionDisplayEvent` 调用点
 * 发的都是标题、状态、路径）。这条上限防的是**将来运行时装进来的第三方插件**，
 * 不假装它是实测出来的数。
 */
const BODY_LIMIT = 1_500;

/**
 * 把本体摊成一段可读的文字。**读不动就说读不动**，不返回空。
 *
 * 序列化会失败的情形是真实存在的（循环引用、`BigInt`）：这一行是排障用的最后一根
 * 稻草，它自己抛出去只会让整块内容一起消失。
 */
function bodyOf(payload: Record<string, unknown>): string {
  let body: string;
  try {
    /*
     * **不缩进。** 这一行最终落在 `NoticeRow` 的单行提示里，那里的样式不摆等宽字体
     * ——缩进在屏幕上一个像素都看不见，却实打实地吃掉上面那点字符预算（两层嵌套的
     * 载荷能被缩进占掉三到五成）。要读得清楚靠的是 `white-space: pre-wrap` 保住的
     * 那两个换行，不是这里的空格。
     */
    body = JSON.stringify(payload);
  } catch {
    return '这个事件的内容摆不出来：它含有无法转成文本的值。把这一行连同上面的类型名一起反馈给我们，我们据此定位。';
  }
  /*
   * `JSON.stringify` 的类型签名允许返回 `undefined`（入参是 `undefined` / 函数 /
   * symbol 时），而这里的入参一定是 `recordOf` 出来的纯对象——这一支走不到。
   * 留着是因为那个签名不骗人：哪天入参的来路变了，这里给的是一句话而不是 `undefined`
   * 拼进正文。
   */
  if (body === undefined) {
    return '这个事件没有带任何内容。';
  }
  if (body.length <= BODY_LIMIT) {
    return body;
  }
  return `${body.slice(0, BODY_LIMIT)}\n（内容过长，这里只摆出前 ${String(BODY_LIMIT)} 个字符，完整内容共 ${String(body.length)} 个字符。）`;
}

/**
 * 这一行的**正文**：给人看的那句话（如果有）+ 类型名 + **本体原样**。
 *
 * ## 为什么本体一定要摆出来
 *
 * 用户报过一次原话是「这个问题无法 debug」的缺陷：屏幕上只有一个警告图标和两个
 * `$unknown`，日志里也没有（帧不落盘）。此前这里在取不到 `message` 时退到类型名就
 * 收手——而类型名恰恰是那次唯一没有信息量的东西（它就是 `$unknown` 本身）。
 *
 * 那次的根因在宿主一侧、已经从源头修掉（`topos-host` 的 `envelope.ts` 的
 * `wireEnvelope`）。**这里是第二道防线**：界面收到自己认不出的东西仍然会发生——插件
 * 是运行时装进来的，协议还会往上抬次版本。那时屏幕上必须留下足够定位的东西。
 *
 * ## 顺序是有讲究的
 *
 * `message` 在最前面：它是插件写给人看的那句话，先给人看。**但本体照样跟着**——
 * 两者不是二选一，此前有 `message` 时本体被整个丢掉，而排障要的正是本体。
 */
function textOf(payload: Record<string, unknown>, type: string): string {
  const message = stringOf(payload.message);
  const head = message === undefined ? type : `${message}\n\n${type}`;
  return `${head}\n\n${bodyOf(payload)}`;
}

/**
 * 把一个逃生舱事件投影成一行。
 *
 * **行标识带上运行标识**（`rowIdOf` 那条纪律）：序号由服务端按运行计数，
 * 裸序号会让两轮的同号帧撞成同一个 React key。
 */
export function applyForeign(
  state: TranscriptState,
  seq: number,
  seen: ReadonlySet<string>,
  event: Record<string, unknown>,
  runId: string | undefined,
): TranscriptState {
  const type = stringOf(event.unknownType) ?? '$unknown';
  const payload = recordOf(event.payload);
  if (type === 'topos.external-agent.message') {
    const message = applyExternalMessage(state, seq, seen, payload, runId);
    if (message !== undefined) {
      return message;
    }
  }
  const plugin = parsePluginEventType(type);
  if (plugin !== undefined) {
    return applyNamespaced(state, seq, seen, { type, payload, runId, owner: plugin });
  }
  const view = presentationOf(payload[PRESENTATION_FIELD]);
  const id = `${runId === undefined ? '' : `${runId}-`}foreign-${String(seq)}`;
  const base: GuiRow = { id, kind: 'view', seq, frozen: true, name: type };
  if (view !== undefined) {
    return { lastSeq: seq, seen, rows: insertRow(state.rows, { ...base, view }, runId) };
  }
  const text = textOf(payload, type);
  /*
   * 级别照收：插件说这是一次失败，界面就该按失败呈现（红块）而不是一行灰字。
   * 认不出的级别在取色那一层已经落到中性档（`noticeToneOf`），这里不再判一次。
   */
  const level = stringOf(payload.level);
  return {
    lastSeq: seq,
    seen,
    rows: insertRow(
      state.rows,
      {
        ...base,
        kind: 'unknown',
        text,
        preview: text,
        ...(level === undefined ? {} : { status: level }),
      },
      runId,
    ),
  };
}
