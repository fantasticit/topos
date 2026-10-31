/**
 * 模型档案上的资料快照与每个字段的来源。
 *
 * 只用于展示与判断「这个值能不能被资料库更新」。运行时只读档案自身的 `contextWindow`、
 * `thinking` 等字段：资料库升级因此不会静默改变运行行为。
 */
export const MODEL_FACT_SOURCES = ['manual', 'endpoint', 'catalog', 'canonical', 'name'] as const;
export type ModelFactSource = (typeof MODEL_FACT_SOURCES)[number];

export interface ModelKnowledge {
  readonly displayName?: string | undefined;
  /** 上限事实；不等于 `defaults.maxOutputTokens`，后者是真实请求参数。 */
  readonly maxOutputTokens?: number | undefined;
  readonly dimensions?: number | undefined;
  readonly toolCalls?: boolean | undefined;
  readonly thinking?:
    | {
        readonly levels?: readonly string[] | undefined;
        readonly toggle?: boolean | undefined;
        readonly budget?: boolean | undefined;
      }
    | undefined;
  readonly releaseDate?: string | undefined;
  readonly sources: Readonly<Record<string, ModelFactSource>>;
  readonly catalogVersion?: string | undefined;
  /** 用户在补全清单里没有勾选的字段：建议保留，但不再提醒。 */
  readonly dismissed?: readonly string[] | undefined;
}

function isPlainObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isPositiveIntegerOrAbsent(value: unknown): boolean {
  return value === undefined || (Number.isInteger(value) && (value as number) > 0);
}

export function validateModelKnowledge(knowledge: unknown): void {
  if (knowledge === undefined) {
    return;
  }
  if (!isPlainObject(knowledge) || !isPlainObject(knowledge.sources)) {
    throw new TypeError('模型资料必须是对象，且带来源记录。');
  }
  if (
    !Object.values(knowledge.sources).every((source) =>
      (MODEL_FACT_SOURCES as readonly unknown[]).includes(source),
    )
  ) {
    throw new TypeError('模型资料的来源记录不受支持。');
  }
  if (
    knowledge.dismissed !== undefined &&
    !(
      Array.isArray(knowledge.dismissed) &&
      knowledge.dismissed.every((field) => typeof field === 'string')
    )
  ) {
    throw new TypeError('模型资料的忽略记录必须是字符串数组。');
  }
  if (
    !isPositiveIntegerOrAbsent(knowledge.maxOutputTokens) ||
    !isPositiveIntegerOrAbsent(knowledge.dimensions)
  ) {
    throw new TypeError('模型资料的容量必须是正整数。');
  }
}
