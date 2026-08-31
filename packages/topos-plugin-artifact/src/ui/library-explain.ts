import type { UiControlProxy } from '@topos/ui-extension';

/**
 * 一次「这份产物怎么了」的回答。
 *
 * 三种结局分开表达（与 core 的 `ArtifactLookup` 同构）：可用的能取回，已清理的
 * 只剩元数据，不存在的说明标识本身就错了——**后续处置完全不同**，因此在类型上
 * 就分开，而不是让界面去比对某个可空字段。
 */
export interface ArtifactExplanation {
  readonly id: string;
  readonly kind: 'available' | 'cleaned' | 'missing';
  /** 宿主给的那句人话（来自 core 的 `explainLookup`）。界面不自己编。 */
  readonly text: string;
  /** 元数据里的名字。**「不存在」那一档没有**——它连元数据都没有。 */
  readonly name?: string | undefined;
}

const KINDS = ['available', 'cleaned', 'missing'] as const;

/**
 * 问宿主一句：这个标识的结局是什么。
 *
 * **老宿主不认这个方法时给不出解释，而不是让整页崩掉**——代价至多是点下去仍然
 * 没有反应，那正是接线之前的样子。
 */
export async function explainArtifact(
  bridge: UiControlProxy,
  id: string,
  workspaceId?: string,
): Promise<ArtifactExplanation | undefined> {
  const raw = await bridge
    .call('@topos/plugin-artifact.explain', {
      id,
      ...(workspaceId === undefined || workspaceId === '' ? {} : { workspaceId }),
    })
    .catch(() => undefined);
  return explanationOf(id, raw);
}

/**
 * 把回答读成一个结局。
 *
 * **读不出来时不硬凑一个**：把它当成「不存在」会告诉用户"这东西从来没有过"，
 * 而事实只是这一问没答上来——那比不说话更坏。
 */
export function explanationOf(id: string, raw: unknown): ArtifactExplanation | undefined {
  if (typeof raw !== 'object' || raw === null) {
    return undefined;
  }
  const body = raw as { lookup?: unknown; explanation?: unknown };
  const kind = kindOf(body.lookup);
  if (kind === undefined || typeof body.explanation !== 'string') {
    return undefined;
  }
  const name = nameOf(body.lookup);
  return { id, kind, text: body.explanation, ...(name === undefined ? {} : { name }) };
}

function kindOf(lookup: unknown): ArtifactExplanation['kind'] | undefined {
  if (typeof lookup !== 'object' || lookup === null) {
    return undefined;
  }
  const value = (lookup as { kind?: unknown }).kind;
  return KINDS.find((one) => one === value);
}

function nameOf(lookup: unknown): string | undefined {
  if (typeof lookup !== 'object' || lookup === null) {
    return undefined;
  }
  const entry = (lookup as { entry?: unknown }).entry;
  if (typeof entry !== 'object' || entry === null) {
    return undefined;
  }
  const artifact = (entry as { artifact?: unknown }).artifact;
  if (typeof artifact !== 'object' || artifact === null) {
    return undefined;
  }
  const name = (artifact as { name?: unknown }).name;
  return typeof name === 'string' ? name : undefined;
}
