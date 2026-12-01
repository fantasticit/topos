/**
 * 呈现描述里**标记与活动摘要**那几格的防御性解码（U6 `mark` / U7 `activity`，design §23.9）。
 *
 * 与 `presentation.ts` 同一条纪律：线上来的东西一律不可信，认不出的不猜。
 *
 *  - 标记是**闭集**：闭集外的值当作缺席（标记位留空，不画问号、不落到任何缺省图形）；
 *  - 活动的状态与标记同一闭集；认不出但给了状态词 → 中性档徽章原样显示文字；都没有 →
 *    不画徽章；
 *  - 进度必须是非负整数、`done ≤ total`、`total ≥ 1`，否则**整格不出**——不夹取、不显示 0/0；
 *  - 类别词超 8 字、状态词超 6 字截断并以「…」收尾，说明行至多 80 字；截断处保留全文给
 *    悬浮提示与读屏名。
 */
import { DISPLAY_MARKS, type DisplayMark } from '@topos/core/protocol';

import { toneOf, type AgentTone } from './agent-identity.js';

export { DISPLAY_MARKS, type DisplayMark };

/** 终态：活动行到这三档即离开面板（与现状「终态即离开」一致）。 */
export const TERMINAL_MARKS: ReadonlySet<DisplayMark> = new Set(['done', 'failed', 'stopped']);

/** 闭集里每一档的缺省词：条目没写状态字时作读屏名，活动没写状态词时作徽章文字。 */
export const MARK_DEFAULT_LABELS: Readonly<Record<DisplayMark, string>> = {
  done: '已完成',
  running: '运行中',
  pending: '待办',
  blocked: '受阻',
  failed: '失败',
  stopped: '已停止',
};

const KIND_LABEL_LIMIT = 8;
const WAITING_LABEL_LIMIT = 8;
const STATUS_LABEL_LIMIT = 6;
const DETAIL_LIMIT = 80;
const SEED_LIMIT = 128;
const KEY_LIMIT = 128;

export function markOf(value: unknown): DisplayMark | undefined {
  return typeof value === 'string' && (DISPLAY_MARKS as readonly string[]).includes(value)
    ? (value as DisplayMark)
    : undefined;
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function textOf(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const text = value.trim();
  return text === '' ? undefined : text;
}

/** 截断后的一份 + 全文。没截断时两份相同。 */
export interface Clipped {
  readonly text: string;
  readonly full: string;
}

function clipped(value: unknown, limit: number): Clipped | undefined {
  const full = textOf(value);
  if (full === undefined) {
    return undefined;
  }
  return { text: full.length <= limit ? full : `${full.slice(0, limit - 1)}…`, full };
}

/** 一个不透明的短标识（键、种子）：非空字符串且不超长，否则视为缺席。 */
export function tokenOf(value: unknown, limit = KEY_LIMIT): string | undefined {
  return typeof value === 'string' && value !== '' && value.length <= limit ? value : undefined;
}

export interface PresentationProgress {
  readonly done: number;
  readonly total: number;
}

function progressOf(value: unknown): PresentationProgress | undefined {
  const raw = recordOf(value);
  const done = raw?.done;
  const total = raw?.total;
  if (
    typeof done !== 'number' ||
    typeof total !== 'number' ||
    !Number.isSafeInteger(done) ||
    !Number.isSafeInteger(total) ||
    done < 0 ||
    total < 1 ||
    done > total
  ) {
    return undefined;
  }
  return { done, total };
}

export interface PresentationActivity {
  readonly kindLabel: Clipped;
  readonly status?: DisplayMark | undefined;
  /** 徽章文字。缺席即不画徽章（没有状态可说时不编一个）。 */
  readonly statusLabel?: Clipped | undefined;
  readonly progress?: PresentationProgress | undefined;
  readonly detail?: string | undefined;
  /** 这一项还没完时它所在那一段的状态胶囊上的话（≤ 8 字）；缺席即「<类别词>运行中」。 */
  readonly waitingLabel?: string | undefined;
  /** 类别词后的标签（执行者、受阻原因），至多两枚。 */
  readonly tags: readonly { readonly label: string; readonly tone: AgentTone }[];
}

const TAG_LIMIT = 16;

function activityTagsOf(value: unknown): PresentationActivity['tags'] {
  return (Array.isArray(value) ? value : [])
    .flatMap((raw: unknown) => {
      const record = recordOf(raw);
      const label = clipped(typeof raw === 'string' ? raw : record?.label, TAG_LIMIT)?.text;
      return label === undefined ? [] : [{ label, tone: toneOf(record?.tone) }];
    })
    .slice(0, 2);
}

function statusLabelOf(raw: Record<string, unknown>, status: DisplayMark | undefined) {
  const given = clipped(raw.statusLabel, STATUS_LABEL_LIMIT);
  if (given !== undefined) {
    return given;
  }
  return status === undefined
    ? undefined
    : clipped(MARK_DEFAULT_LABELS[status], STATUS_LABEL_LIMIT);
}

export function activityOf(value: unknown): PresentationActivity | undefined {
  const raw = recordOf(value);
  const kindLabel = raw === undefined ? undefined : clipped(raw.kindLabel, KIND_LABEL_LIMIT);
  if (raw === undefined || kindLabel === undefined) {
    return undefined;
  }
  const status = markOf(raw.status);
  const statusLabel = statusLabelOf(raw, status);
  const progress = progressOf(raw.progress);
  const detail = clipped(raw.detail, DETAIL_LIMIT)?.text;
  const waitingLabel = clipped(raw.waitingLabel, WAITING_LABEL_LIMIT)?.text;
  return {
    kindLabel,
    tags: activityTagsOf(raw.tags),
    ...(status === undefined ? {} : { status }),
    ...(statusLabel === undefined ? {} : { statusLabel }),
    ...(progress === undefined ? {} : { progress }),
    ...(detail === undefined ? {} : { detail }),
    ...(waitingLabel === undefined ? {} : { waitingLabel }),
  };
}

/** 身份章种子：不透明串，平台不认 Agent 名。 */
export function avatarSeedOf(value: unknown): string | undefined {
  return tokenOf(recordOf(value)?.seed, SEED_LIMIT);
}

/** 身份章的图标种子：只在主种子读得出时才认（单独一颗图标种子没有意义）。 */
export function avatarIconSeedOf(value: unknown): string | undefined {
  return avatarSeedOf(value) === undefined
    ? undefined
    : tokenOf(recordOf(value)?.iconSeed, SEED_LIMIT);
}

export function correlationKeyOf(value: unknown): string | undefined {
  return tokenOf(recordOf(value)?.key);
}

/** 放置：识别活动面板及正文脚注，其余一律当缺席（转录卡）。 */
export function placementOf(value: unknown): 'activity' | 'footer' | undefined {
  return value === 'activity' || value === 'footer' ? value : undefined;
}
