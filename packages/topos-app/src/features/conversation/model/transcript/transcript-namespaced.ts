/**
 * **命名空间扩展帧**（`plugin.<pluginKey>.<local>`）进转录的通用规则（G2 / U6，design §23.8）。
 *
 * owner 由平台从事件类型解析（`parsePluginEventType`），载荷里自报的任何身份都不算。
 * 规则只对这一类帧生效；非命名空间的扩展帧维持 `transcript-foreign.ts` 的旧路：
 *
 *  1. 不带呈现描述 → 只记序号，不出行（命名空间帧是 owner 的私有通道，摆一行原始
 *     载荷只会把内部结构甩给用户）；
 *  2. 带 `key` → 同 (owner, key) 后到者整张替换先到者，**位置取首帧**，跨运行同样生效；
 *  3. 带 `absorbsToolCallId` → 藏起同一轮里**回执 owner 与本帧 owner 相同**的那张工具卡。
 *     owner 不同一律不藏：否则插件 A 能藏掉插件 B 的调用，这是安全闸，不是排版偏好；
 *  4. 带 `files` 文件块（U14）→ 每份文件落成一行文件，规则在 `transcript-file-block.ts`；
 *     描述除文件块外没有别的正文时不另画卡片——文件区就是它的全部呈现；
 *  0. 带 `speech`（带署名的流式正文，design §23.15 v2 修订）→ 交通用轮次组件画，规则在
 *     `transcript-speech.ts`；它不是卡片，不看 `display`；
 *  5. 带键且带 `instance`（实时卡实例，design §23.22）→ 行上记下实例，成组与交给 owner 界面画的
 *     规则在 `transcript-groups.ts` 的 `groupInstances`；替换仍按规则 2（同 owner 同键）。
 */
import type { ParsedPluginEventType } from '@topos/plugin-contract';
import { SPEECH_FIELD, speechOf } from '@topos/core/protocol';

import {
  PRESENTATION_FIELD,
  presentationControlOf,
  presentationOf,
  type Presentation,
} from '../../../../shared/lib/presentation.js';
import { applyFileBlock } from './transcript-file-block.js';
import { applySpeech } from './transcript-speech.js';
import { insertRow } from './transcript-rows.js';
import type { GuiRow, TranscriptState } from './transcript-types.js';

interface NamespacedFrame {
  readonly type: string;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly runId: string | undefined;
  readonly owner: ParsedPluginEventType;
}

/** 键控行的标识与运行无关：同一会话里后一轮的快照要替换前一轮那张。 */
function keyedRowId(owner: ParsedPluginEventType, key: string): string {
  return `plugin-view::${owner.pluginKey}::${key}`;
}

export function applyNamespaced(
  state: TranscriptState,
  seq: number,
  seen: ReadonlySet<string>,
  frame: NamespacedFrame,
): TranscriptState {
  const speech = speechOf(frame.payload[SPEECH_FIELD]);
  if (speech !== undefined) {
    return applySpeech(state, seq, seen, {
      speech,
      ownerKey: frame.owner.pluginKey,
      runId: frame.runId,
    });
  }
  const raw = frame.payload[PRESENTATION_FIELD];
  const view = presentationOf(raw);
  if (view === undefined) {
    return { ...state, lastSeq: seq, seen };
  }
  if (view.files !== undefined) {
    const rows = applyFileBlock(state.rows, view.files, {
      seq,
      runId: frame.runId,
      owner: frame.owner.pluginId,
      ownerKey: frame.owner.pluginKey,
    });
    if (view.blocks.length === 0) {
      return { lastSeq: seq, seen, rows: [...rows] };
    }
    return applyCard({ ...state, rows: [...rows] }, seq, seen, frame, {
      ...view,
      files: undefined,
    });
  }
  return applyCard(state, seq, seen, frame, view);
}

function applyCard(
  state: TranscriptState,
  seq: number,
  seen: ReadonlySet<string>,
  frame: NamespacedFrame,
  view: Presentation,
): TranscriptState {
  const control = presentationControlOf(frame.payload[PRESENTATION_FIELD]);
  const arrival = state.rows.reduce((max, one) => Math.max(max, one.viewArrival ?? 0), 0) + 1;
  const id =
    control.key === undefined
      ? `${frame.runId === undefined ? '' : `${frame.runId}-`}foreign-${String(seq)}`
      : keyedRowId(frame.owner, control.key);
  const row: GuiRow = {
    id,
    kind: 'view',
    seq,
    frozen: true,
    name: frame.type,
    view,
    pluginOwner: frame.owner.pluginId,
    ...(control.key === undefined ? {} : { viewKey: control.key }),
    viewArrival: arrival,
    ...(control.absorbsToolCallId === undefined
      ? {}
      : { absorbs: { callId: control.absorbsToolCallId, runId: frame.runId } }),
    ...(control.instance === undefined ? {} : { viewInstance: control.instance }),
  };
  const index = control.key === undefined ? -1 : state.rows.findIndex((one) => one.id === id);
  if (index === -1) {
    return { lastSeq: seq, seen, rows: insertRow(state.rows, row, frame.runId) };
  }
  const rows = [...state.rows];
  // 整张替换：旧卡上的任何字段都不残留；归属（runId）留在首帧那一轮，位置不动。
  rows[index] = {
    ...row,
    ...(rows[index]?.runId === undefined ? {} : { runId: rows[index]?.runId }),
  };
  return { lastSeq: seq, seen, rows };
}

function absorbKeyOf(owner: string, runId: string | undefined, callId: string): string {
  return `${owner}\u0000${runId ?? ''}\u0000${callId}`;
}

/**
 * 哪些工具行已被同 owner 的卡片吸收。**在上屏那一刻算**，与帧序无关：卡片先于回执
 * 到达时，回执一到、owner 对上，工具行即隐藏。
 */
export function absorbedToolOf(rows: readonly GuiRow[]): (row: GuiRow) => boolean {
  const absorbed = new Set(
    rows.flatMap((row) =>
      row.kind === 'view' && row.pluginOwner !== undefined && row.absorbs !== undefined
        ? [absorbKeyOf(row.pluginOwner, row.absorbs.runId, row.absorbs.callId)]
        : [],
    ),
  );
  if (absorbed.size === 0) {
    return () => false;
  }
  return (row) =>
    row.kind === 'tool' &&
    row.toolOwner !== undefined &&
    row.callId !== undefined &&
    absorbed.has(absorbKeyOf(row.toolOwner, row.runId, row.callId));
}
