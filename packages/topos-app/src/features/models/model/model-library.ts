import {
  type ListedModel,
  type ListedModelChannel,
  type ModelFactSource,
} from '@/platform/host/contracts/model-listings.js';
import { modelThinks } from './model-capability.js';
import {
  purposeHasConsumer,
  purposeOptionOf,
  type ModelPurposeOption,
} from './model-purpose-options.js';

export type LibraryView = 'purpose' | 'provider';

export interface LibraryFilters {
  readonly query: string;
  readonly thinking: boolean;
  readonly vision: boolean;
}

export interface LibraryGroup {
  readonly key: string;
  readonly label: string;
  readonly models: readonly ListedModel[];
}

export const FACT_SOURCE_LABELS: Readonly<Record<ModelFactSource, string>> = {
  manual: '手动设置',
  endpoint: '服务返回',
  catalog: '模型资料库',
  canonical: '原厂资料',
  name: '根据名称判断',
};

export const EMPTY_FILTERS: LibraryFilters = { query: '', thinking: false, vision: false };
const CONFIRM_GROUP = '待确认';
const IDLE_GROUP = '其他';

/** 「用途有疑问」只有这一个判据：提示条、分组与补全清单都读它。 */
export function needsPurposeConfirmation(model: ListedModel): boolean {
  return model.purpose === 'unclassified' || model.suggestion?.purpose !== undefined;
}

export function purposeLabelOf(purpose: string, options: readonly ModelPurposeOption[]): string {
  return purpose === 'unclassified' ? '待分类' : purposeOptionOf(purpose, options).label;
}

function matches(model: ListedModel, filters: LibraryFilters): boolean {
  const query = filters.query.trim().toLocaleLowerCase();
  const text = `${model.displayName} ${model.remoteModelId}`.toLocaleLowerCase();
  return (
    (query === '' || text.includes(query)) &&
    (!filters.thinking || modelThinks(model)) &&
    (!filters.vision || model.inputModalities.includes('image'))
  );
}

function byPurpose(
  models: readonly ListedModel[],
  options: readonly ModelPurposeOption[],
): readonly LibraryGroup[] {
  const confirm = models.filter(needsPurposeConfirmation);
  const settled = models.filter((model) => !needsPurposeConfirmation(model));
  const known = options.map((option) => ({
    key: option.value,
    label: option.label,
    models: settled.filter((model) => model.purpose === option.value),
  }));
  const idle = settled.filter((model) => !purposeHasConsumer(model.purpose, options));
  return [
    { key: 'confirm', label: CONFIRM_GROUP, models: confirm },
    ...known,
    { key: 'idle', label: IDLE_GROUP, models: idle },
  ].filter((group) => group.models.length > 0);
}

function byProvider(
  models: readonly ListedModel[],
  channels: readonly ListedModelChannel[],
): readonly LibraryGroup[] {
  return channels
    .map((channel) => ({
      key: channel.id,
      label: channel.displayName,
      models: models.filter((model) => model.channelId === channel.id),
    }))
    .filter((group) => group.models.length > 0);
}

export function libraryGroups(input: {
  readonly models: readonly ListedModel[];
  readonly channels: readonly ListedModelChannel[];
  readonly options: readonly ModelPurposeOption[];
  readonly view: LibraryView;
  readonly filters: LibraryFilters;
}): readonly LibraryGroup[] {
  const visible = input.models.filter((model) => matches(model, input.filters));
  return input.view === 'purpose'
    ? byPurpose(visible, input.options)
    : byProvider(visible, input.channels);
}

export function libraryEndpointLabel(baseUrl: string): string {
  try {
    const url = new URL(baseUrl);
    return url.port === '' ? url.hostname : `${url.hostname}:${url.port}`;
  } catch {
    return baseUrl;
  }
}
