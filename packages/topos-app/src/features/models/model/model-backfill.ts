import {
  type ListedModel,
  type ModelFactSource,
} from '@/platform/host/contracts/model-listings.js';

export type BackfillField =
  'purpose' | 'inputModalities' | 'outputModalities' | 'contextWindow' | 'thinking';

export interface BackfillChoice {
  readonly field: BackfillField;
  readonly source: ModelFactSource | undefined;
  /** 缺省勾不勾。 */
  readonly checked: boolean;
}

const FIELDS: readonly BackfillField[] = [
  'purpose',
  'inputModalities',
  'outputModalities',
  'contextWindow',
  'thinking',
];

/**
 * 缺省只勾来源确凿的字段。
 *
 * `canonical` 是别家的数字，`name` 是看名字猜的；前者写进窗口会改变压缩时机，后者会改变模型
 * 能被谁使用。这两类必须由用户明确勾选（用户裁决，见 change 的 tasks.md）。
 */
function trusted(source: ModelFactSource | undefined): boolean {
  return source === 'catalog' || source === 'endpoint';
}

export function backfillChoicesOf(model: ListedModel): readonly BackfillChoice[] {
  const suggestion = model.suggestion;
  if (suggestion === undefined) {
    return [];
  }
  return FIELDS.filter((field) => suggestion[field] !== undefined).map((field) => {
    const source = suggestion.sources[field];
    return { field, source, checked: trusted(source) };
  });
}

/**
 * 还需要提醒的模型。只带展示资料的也算：它不改运行行为，但能填上那几格 `—`。
 *
 * 用户没勾选的字段记为已忽略：建议留在详情里，提示条不再为它出现。否则选了保守方案的用户
 * 会永远看着一条消不掉的提醒。
 */
export function backfillModels(models: readonly ListedModel[]): readonly ListedModel[] {
  return models.filter((model) => {
    if (model.suggestion === undefined) {
      return false;
    }
    const ignored = model.knowledge?.dismissed ?? [];
    const choices = backfillChoicesOf(model);
    return choices.length === 0 || choices.some((choice) => !ignored.includes(choice.field));
  });
}
