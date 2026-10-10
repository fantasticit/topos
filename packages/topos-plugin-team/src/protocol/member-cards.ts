/**
 * **成员卡**的线上形状（硬切 C6-6，design §23.22）：一位成员在一项工作上的一次执行，画成转录里的
 * 一张实时卡实例，由本插件自己的 `transcript-card` 界面成组画（`member-cards`）。
 *
 * 浏览器安全：只依赖 `@topos/core/protocol` 与 `@topos/plugin-contract`。节点侧（`member-card-store.ts`）
 * 把成员四帧折成快照写进 {@link MemberCardPayload}；界面侧（`surface-cards/`）只读这份快照——**折叠、
 * 乱序与状态解释全在本插件里**，平台只做「同键后到者替换」与成组。
 */
import type { MemberExecutionRuntime } from './member-frames.js';
import { pluginEventType } from '@topos/plugin-contract';

const OWNER = '@topos/plugin-team';

/** 成员卡帧的线上类型。 */
export const MEMBER_CARD_EVENT = pluginEventType(OWNER, 'member-card');
/** 画成员卡的那个 `transcript-card` 槽界面。 */
export const MEMBER_CARDS_SURFACE = 'member-cards';
/** 团队活动分区（`conversation-inspector` 槽）。 */
export const TEAM_ACTIVITY_SURFACE = 'team-activity';
/** 成组键：连着的成员卡收成一块名册（与迁移前「连续成员成组」同一条规则）。 */
export const MEMBER_CARDS_GROUP = 'members';

/**
 * 执行导轨上的一行（执行导轨 B1）：外部运行时交回的过程条目折叠后的样子。段落按 `id` 合并成一段，
 * 工具步骤按 `id` 更新状态。**只给界面画**，不进团长上下文、不进黑板。
 */
export type MemberTrailEntry =
  | { readonly kind: 'text'; readonly id: string; readonly text: string; readonly thinking?: true }
  /**
   * 一个工具步骤：它的帧（压缩过、不改变折出结果，见 `member-tool-frames.ts`）。界面按与转录同一份
   * 折法（`@topos/ui` 的 `tool-row`）折成一行，由转录同一张过程卡画。
   */
  | { readonly kind: 'tool'; readonly id: string; readonly frames: readonly MemberTrailToolFrame[] }
  | { readonly kind: 'status'; readonly text: string; readonly level: 'info' | 'warn' };

/** 工具步骤的一帧（协议工具帧原样，外加压缩时的 `omitted`）。 */
export type MemberTrailToolFrame = Readonly<Record<string, unknown>> & { readonly type: string };

const TOOL_FRAME_TYPES = new Set([
  'tool.pending',
  'tool.started',
  'tool.progress',
  'tool.finished',
]);

/** 一张成员卡的快照。**每帧都是完整的一份**，界面拿到即画，不与上一份合并。 */
export interface MemberCardPayload {
  /** 卡的键（成员 + 工作项）。**只做 key，不上屏**。 */
  readonly id: string;
  /** 成员名：团里的哪个位置。 */
  readonly member: string;
  /** 用的是哪位专家的本事。 */
  readonly expert: string;
  /** 这一位干的是哪条工作项（黑板留言的主题就是它）。**不上屏**。 */
  readonly workItemId: string;
  /** 交给它的任务；收尾之后是它的结论；跑着时可能是最新一句进度。 */
  readonly task: string;
  /** 派活指令的原文：起手那一帧记下，此后任何一帧都不覆盖。 */
  readonly workTitle?: string | undefined;
  readonly status: string;
  readonly execution?: MemberExecutionRuntime | undefined;
  /** 非正常收尾的原因。**缺席与空串是两件事**（空串 = 上游明确无可奉告）。 */
  readonly reason?: string | undefined;
  readonly locator?: string | undefined;
  /** 本机执行时它在哪个目录里干活（抬头那一格）。 */
  readonly project?: string | undefined;
  /** 这一位所在的团队（界面据它读黑板）。 */
  readonly team?: string | undefined;
  /** 执行导轨：外部运行时交回的过程（按到达顺序，有上限）。没有过程即缺席。 */
  readonly trail?: readonly MemberTrailEntry[] | undefined;
  /** 导轨因上限从最早那头丢掉的行数（界面据它说一句「较早的 N 步未保留」）。 */
  readonly trailOmitted?: number | undefined;
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function executionOf(value: unknown): MemberExecutionRuntime | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const raw = value as Record<string, unknown>;
  if (raw.kind === 'topos' || raw.kind === 'a2a') {
    return { kind: raw.kind };
  }
  return raw.kind === 'local-cli' && typeof raw.provider === 'string'
    ? { kind: 'local-cli', provider: raw.provider }
    : undefined;
}

function toolFramesOf(value: unknown): readonly MemberTrailToolFrame[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const frames = value.filter(
    (one): one is MemberTrailToolFrame =>
      typeof one === 'object' &&
      one !== null &&
      TOOL_FRAME_TYPES.has(String((one as { type?: unknown }).type)),
  );
  return frames.length === 0 ? undefined : frames;
}

function trailEntryOf(value: unknown): MemberTrailEntry | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const raw = value as Record<string, unknown>;
  const id = text(raw.id);
  const body = text(raw.text);
  if (raw.kind === 'text' && id !== undefined && body !== undefined) {
    return { kind: 'text', id, text: body, ...(raw.thinking === true ? { thinking: true } : {}) };
  }
  const frames = toolFramesOf(raw.frames);
  if (raw.kind === 'tool' && id !== undefined && frames !== undefined) {
    return { kind: 'tool', id, frames };
  }
  if (raw.kind === 'status' && body !== undefined) {
    return { kind: 'status', text: body, level: raw.level === 'info' ? 'info' : 'warn' };
  }
  return undefined;
}

function trailOf(value: unknown): readonly MemberTrailEntry[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const entries = value.flatMap((one) => {
    const entry = trailEntryOf(one);
    return entry === undefined ? [] : [entry];
  });
  return entries.length === 0 ? undefined : entries;
}

/** 界面侧的防御性读取：认不出的整张不画（缺键、缺成员名或缺工作项）。 */
export function memberCardPayloadOf(value: unknown): MemberCardPayload | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined;
  }
  const raw = value as Record<string, unknown>;
  const id = text(raw.id);
  const member = text(raw.member);
  const workItemId = text(raw.workItemId);
  if (id === undefined || id === '' || member === undefined || workItemId === undefined) {
    return undefined;
  }
  const optional = {
    workTitle: text(raw.workTitle),
    execution: executionOf(raw.execution),
    reason: text(raw.reason),
    locator: text(raw.locator),
    project: text(raw.project),
    team: text(raw.team),
    trail: trailOf(raw.trail),
    trailOmitted:
      typeof raw.trailOmitted === 'number' &&
      Number.isSafeInteger(raw.trailOmitted) &&
      raw.trailOmitted > 0
        ? raw.trailOmitted
        : undefined,
  };
  return {
    id,
    member,
    expert: text(raw.expert) ?? '',
    workItemId,
    task: text(raw.task) ?? '',
    status: text(raw.status) ?? 'running',
    ...Object.fromEntries(Object.entries(optional).filter(([, one]) => one !== undefined)),
  };
}
