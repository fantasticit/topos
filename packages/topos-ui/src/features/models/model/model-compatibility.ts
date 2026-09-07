import {
  type ListedModel,
  type ModelBindingRequirements,
  type ModelModality,
  type ModelRequirement,
} from '../../../platform/host/contracts/model-listings.js';

function includesAll(
  actual: readonly ModelModality[],
  required: readonly ModelModality[] | undefined,
): boolean {
  return required === undefined || required.every((one) => actual.includes(one));
}

function matches(model: ListedModel, requirement: ModelRequirement): boolean {
  return (
    model.purpose === requirement.purpose &&
    includesAll(model.inputModalities, requirement.inputModalities) &&
    includesAll(model.outputModalities, requirement.outputModalities)
  );
}

/** 与 core 使用同一套“任一方案满足即可”语义；前端仅筛选，宿主仍是最终校验边界。 */
export function isListedModelCompatible(
  model: ListedModel,
  requirements: ModelBindingRequirements,
): boolean {
  return (
    model.available !== false &&
    model.purpose !== 'unclassified' &&
    requirements.anyOf.some((one) => matches(model, one))
  );
}

export const MAIN_MODEL_REQUIREMENTS: ModelBindingRequirements = {
  anyOf: [{ purpose: 'chat', inputModalities: ['text'], outputModalities: ['text'] }],
};

export function compatibleChatModels(models: readonly ListedModel[]): readonly ListedModel[] {
  return models.filter((model) => isListedModelCompatible(model, MAIN_MODEL_REQUIREMENTS));
}

export function groupedModelOptions(models: readonly ListedModel[]) {
  const grouped = new Map<string, ListedModel[]>();
  for (const model of models) {
    const entries = grouped.get(model.channelDisplayName) ?? [];
    entries.push(model);
    grouped.set(model.channelDisplayName, entries);
  }
  return [...grouped].map(([label, entries]) => ({
    label,
    options: entries.map((model) => ({ value: model.id, label: model.displayName })),
  }));
}
