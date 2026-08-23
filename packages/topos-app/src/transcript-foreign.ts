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
import { insertRow } from './transcript-rows.js';
import { presentationOf, PRESENTATION_FIELD } from './presentation.js';
import type { GuiRow, TranscriptState } from './transcript-model.js';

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
 * 这一行的**正文**。
 *
 * `message` 是逃生舱之外唯一有普遍性的约定——协议里 `notice` 用的就是它，插件照着写
 * 是最省事的一条路。取不到就退到类型名（见文件头第 2 条）。
 */
function textOf(payload: Record<string, unknown>, type: string): string {
  return stringOf(payload.message) ?? type;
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
