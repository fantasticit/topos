/**
 * **通用 `@` 候选提供者**（design §23.22）。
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
}

export interface MentionSection {
  readonly owner: string;
  readonly source: string;
  readonly title: string;
  readonly hint?: string | undefined;
  readonly candidates: readonly MentionCandidate[];
}

/** 所属插件已停用的来源（C8-6 在 `@` 列表底部据此画一行通用提示；本片不画）。 */
export interface DormantMentionSource {
  readonly owner: string;
  readonly title: string;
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
): readonly MentionSource[] {
  return catalog
    .filter((plugin) => LIVE_STATES.has(plugin.state))
    .flatMap((plugin) =>
      // owner 由平台按目录行写在最后：来源对象里自带的任何 `owner` 一律被盖掉。
      (plugin.mentionSources ?? []).map((source) => ({
        id: source.id,
        title: source.title,
        list: source.list,
        ...(source.hint === undefined ? {} : { hint: source.hint }),
        owner: plugin.id,
      })),
    )
    .sort(bySourceKey);
}

export function dormantMentionSourcesOf(
  catalog: readonly CatalogRowWithMentions[],
): readonly DormantMentionSource[] {
  return catalog
    .filter((plugin) => !LIVE_STATES.has(plugin.state) && (plugin.mentionSources ?? []).length > 0)
    .map((plugin) => ({ owner: plugin.id, title: plugin.capability?.title ?? plugin.id }))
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
