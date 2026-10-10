/**
 * **成员卡**的线上形状（硬切 C6-6，design §23.21）：一位成员在一项工作上的一次执行，画成转录里的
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
