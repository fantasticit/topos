/**
 * **通用输入框候选提供者**（design §23.22）。
 *
 * 平台不认识候选是谁：插件在 manifest 里登记一份来源（节标题、可选占位提示、本插件的一个列举
 * control），`@` 列表把每份来源的答复画成一节，选中即插入一条 Agent 提及。
 *
 * **一条候选的身份是 (owner, source, id)**：`owner` 由平台按被调的那份来源标注，答复里自称的
 * 任何归属都不认；不同插件撞上同一个标识互不相干。
 */
import type { AvatarRef } from '../../../shared/lib/avatar-source.js';

/** 目录行里这一层只认的那几格（与插件目录解码结果同形，不依赖目录那个功能模块）。 */
interface CatalogRowWithMentions {
  readonly id: string;
  readonly state: string;
  readonly capability?: { readonly title: string } | undefined;
  readonly mentionSources?:
    | readonly {
        readonly id: string;
        readonly title: string;
        readonly hint?: string | undefined;
        readonly list: string;
        readonly trigger?: 'slash' | undefined;
        readonly mentionKind?: string | undefined;
        readonly placement?: 'leading' | undefined;
        readonly imageRead?: string | undefined;
        readonly insert?: 'recipient' | undefined;
      }[]
    | undefined;
}

export interface MentionSource {
  /** 登记这份来源的插件。 */
  readonly owner: string;
  readonly id: string;
  readonly title: string;
  readonly hint?: string | undefined;
  readonly list: string;
  readonly trigger?: 'slash' | undefined;
  readonly mentionKind?: string | undefined;
  readonly placement?: 'leading' | undefined;
  readonly imageRead?: string | undefined;
  readonly insert?: 'recipient' | undefined;
}

export interface MentionCandidate {
  readonly owner: string;
  readonly source: string;
  /** 提及的目标标识（插件给的不透明值，原样插进提及）。 */
  readonly id: string;
  readonly label: string;
  /** 行尾那句说明，平台原样显示。 */
  readonly detail?: string | undefined;
  readonly avatar?: AvatarRef | undefined;
  /** 身份种子：平台用现有身份算法从它取兜底头像，不解释它。 */
  readonly seed?: string | undefined;
  /** 本机运行时的产品名（取品牌图标）；认不出即落通用图标。 */
  readonly product?: string | undefined;
  readonly image?: CandidateImageRef | undefined;
  readonly tone?: string | undefined;
}

export interface CandidateImageRef {
  readonly owner: string;
  readonly read: string;
  readonly params: Readonly<Record<string, string>>;
  readonly revision: string;
}

export interface MentionSection {
  readonly owner: string;
  readonly source: string;
  readonly title: string;
  readonly hint?: string | undefined;
  readonly insert?: 'recipient' | undefined;
  readonly candidates: readonly MentionCandidate[];
  readonly mentionKind?: string | undefined;
  readonly trigger?: 'slash' | undefined;
  readonly placement?: 'leading' | undefined;
}

/**
 * 所属插件已停用的来源（S-APP-17：`@` 列表底部据此画一行通用提示）。`title` 是插件**给人看的
 * 显示名**，解析不到即缺席——绝不回落到插件标识；`source` 是这份来源自己的标题（「通过 @ 选择
 * <它>」），由插件清单提供，平台不写。
 */
export interface DormantMentionSource {
  readonly owner: string;
  readonly title?: string | undefined;
  readonly source: string;
}

const LIVE_STATES = new Set(['active', 'degraded']);

/** 一份来源至多列这么多条：上限是这一节唯一的性能闸。 */
export const MENTION_CANDIDATE_LIMIT = 50;

function bySourceKey(a: MentionSource, b: MentionSource): number {
  return a.owner === b.owner ? a.id.localeCompare(b.id) : a.owner.localeCompare(b.owner);
}

/** 目录里正在运行的插件登记的来源，按 (owner, id) 字典序——顺序不取决于目录先后。 */
export function mentionSourcesOf(
  catalog: readonly CatalogRowWithMentions[],
  switches: readonly MentionSwitch[] = [],
): readonly MentionSource[] {
  return catalog
    .filter((plugin) => LIVE_STATES.has(plugin.state) && !switchedOff(plugin, switches))
    .flatMap((plugin) =>
      // owner 由平台按目录行写在最后：来源对象里自带的任何 `owner` 一律被盖掉。
      (plugin.mentionSources ?? []).map((source) => ({
        id: source.id,
        title: source.title,
        list: source.list,
        ...(source.hint === undefined ? {} : { hint: source.hint }),
        ...(source.insert === undefined ? {} : { insert: source.insert }),
        ...(source.trigger === undefined
          ? {}
          : {
              trigger: source.trigger,
              mentionKind: source.mentionKind,
              ...(source.placement === undefined ? {} : { placement: source.placement }),
            }),
        ...(source.imageRead === undefined ? {} : { imageRead: source.imageRead }),
        owner: plugin.id,
      })),
    )
    .sort(bySourceKey);
}

/** 启停开关（`plugin.list` 的启用栏）：关着即停用，不等运行状态跟上（与宿主同一判据）。 */
interface MentionSwitch {
  readonly packageName: string;
  readonly enabled: boolean;
}

function switchedOff(plugin: { readonly id: string }, switches: readonly MentionSwitch[]): boolean {
  return switches.some((one) => one.packageName === plugin.id && !one.enabled);
}

/** 一个插件一行：已停用（运行状态不在跑，或开关关着）且声明过 `@` 来源。 */
export function dormantMentionSourcesOf(
  catalog: readonly CatalogRowWithMentions[],
  switches: readonly MentionSwitch[] = [],
): readonly DormantMentionSource[] {
  return catalog
    .filter(
      (plugin) =>
        (!LIVE_STATES.has(plugin.state) || switchedOff(plugin, switches)) &&
        (plugin.mentionSources ?? []).some((source) => source.trigger !== 'slash'),
    )
    .map((plugin) => {
      const title = plugin.capability?.title.trim();
      return {
        owner: plugin.id,
        source: plugin.mentionSources?.find((one) => one.trigger !== 'slash')?.title ?? '',
        ...(title === undefined || title === '' ? {} : { title }),
      };
    })
    .sort((a, b) => a.owner.localeCompare(b.owner));
}

function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

function avatarOf(value: unknown): AvatarRef | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined;
  }
  const row = value as Record<string, unknown>;
  const id = textOf(row.id);
  const path = textOf(row.path);
  return id === undefined || path === undefined ? undefined : { id, path };
}

function imageOf(value: unknown, source: MentionSource): CandidateImageRef | undefined {
  if (
    source.imageRead === undefined ||
    typeof value !== 'object' ||
    value === null ||
    Array.isArray(value)
  ) {
    return undefined;
  }
  const row = value as Record<string, unknown>;
  const params = row.params;
  const revision = textOf(row.revision);
  if (
    revision === undefined ||
    typeof params !== 'object' ||
    params === null ||
    Array.isArray(params) ||
    !Object.values(params).every((part) => typeof part === 'string')
  ) {
    return undefined;
  }
  return {
    owner: source.owner,
    read: source.imageRead,
    params: params as Record<string, string>,
    revision,
  };
}

function candidateOf(value: unknown, source: MentionSource): MentionCandidate | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const row = value as Record<string, unknown>;
  const id = textOf(row.id);
  const label = textOf(row.label);
  if (id === undefined || label === undefined) {
    return null;
  }
  const optional = {
    detail: textOf(row.detail),
    avatar: avatarOf(row.avatar),
    seed: textOf(row.seed),
    product: textOf(row.product),
    image: imageOf(row.image, source),
    tone: textOf(row.tone),
  };
  return {
    owner: source.owner,
    source: source.id,
    id,
    label,
    ...Object.fromEntries(Object.entries(optional).filter(([, one]) => one !== undefined)),
  };
}

/**
 * 一份来源的列举答复 → 一节。**宽进**：缺标识或名称整条丢，其余非法格当缺席，未知字段不带
 * 过来；同一份来源里重复的标识只留第一条；至多 `limit` 条。归属一律按被调的来源标注。
 */
export function mentionSectionOf(
  value: unknown,
  source: MentionSource,
  limit = MENTION_CANDIDATE_LIMIT,
): MentionSection {
  const page =
    typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  const rows = Array.isArray(page.items) ? page.items : [];
  const seen = new Set<string>();
  const candidates = rows.flatMap((row) => {
    const parsed = candidateOf(row, source);
    if (parsed === null || seen.has(parsed.id)) {
      return [];
    }
    seen.add(parsed.id);
    return [parsed];
  });
  return {
    owner: source.owner,
    source: source.id,
    title: source.title,
    ...(source.hint === undefined ? {} : { hint: source.hint }),
    ...(source.insert === undefined ? {} : { insert: source.insert }),
    ...(source.trigger === undefined
      ? {}
      : { trigger: source.trigger, mentionKind: source.mentionKind }),
    ...(source.placement === undefined ? {} : { placement: source.placement }),
    candidates: candidates.slice(0, limit),
  };
}

/** 按针过滤（名称、标识或说明里含针，不分大小写）；过滤后空掉的那一节整节不摆。 */
export function matchingMentions(
  sections: readonly MentionSection[],
  needle: string,
): readonly MentionSection[] {
  const query = needle.trim().toLocaleLowerCase();
  return sections
    .map((section) => ({
      ...section,
      candidates:
        query === ''
          ? section.candidates
          : section.candidates.filter((candidate) =>
              `${candidate.label} ${candidate.id} ${candidate.detail ?? ''}`
                .toLocaleLowerCase()
                .includes(query),
            ),
    }))
    .filter((section) => section.candidates.length > 0);
}

/** 输入框占位句里那个词：第一节有候选、且声明了提示的来源。 */
export function mentionHintOf(sections: readonly MentionSection[]): string | undefined {
  return sections.find((section) => section.candidates.length > 0 && section.hint !== undefined)
    ?.hint;
}

/** 提示行的那句话（S-APP-17）：有显示名说出名字与去处，没有就用通用说法。 */
export function dormantMentionTextOf(dormant: DormantMentionSource): string {
  if (dormant.title === undefined) {
    return '一个提供 @ 选项的插件已停用，输入的 @ 将作为普通文字发送给当前模型。';
  }
  const what = dormant.source === '' ? '' : `，暂时无法通过 @ 选择${dormant.source}`;
  return `「${dormant.title}」插件已停用${what}，输入的 @ 将作为普通文字发送给当前模型。如需使用，请打开「插件」页的「插件」页签，在「内置插件」一组中启用「${dormant.title}」。`;
}

/**
 * 一位收件人归哪个插件：在作为收件人登记的那几节里按标识找，**恰好一家**才算——两家撞同一标识即
 * 谁都不认（fail-closed，别让一家借另一家的收件人拿到附注）。
 */
export function recipientOwnerOf(
  sections: readonly MentionSection[],
  id: string,
): string | undefined {
  const owners = new Set(
    sections
      .filter((section) => section.insert === 'recipient')
      .filter((section) => section.candidates.some((candidate) => candidate.id === id))
      .map((section) => section.owner),
  );
  return owners.size === 1 ? [...owners][0] : undefined;
}
