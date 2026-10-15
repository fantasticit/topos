import type { ModelModality } from '@/platform/host/contracts/model-listings.js';

export interface ModelPurposeOption {
  readonly value: string;
  readonly label: string;
  readonly inputModalities: readonly ModelModality[];
  readonly outputModalities: readonly ModelModality[];
}

interface PurposeCapability {
  readonly id: string;
  readonly title?: string | undefined;
  readonly models?:
    | readonly {
        readonly requirements: {
          readonly anyOf: readonly {
            readonly purpose: string;
            readonly inputModalities?: readonly ModelModality[] | undefined;
            readonly outputModalities?: readonly ModelModality[] | undefined;
          }[];
        };
      }[]
    | undefined;
}

export const CORE_MODEL_PURPOSE_OPTIONS: readonly ModelPurposeOption[] = Object.freeze([
  Object.freeze({
    value: 'chat',
    label: '对话',
    inputModalities: Object.freeze(['text'] as const),
    outputModalities: Object.freeze(['text'] as const),
  }),
  Object.freeze({
    value: 'embedding',
    label: '向量嵌入',
    inputModalities: Object.freeze(['text'] as const),
    outputModalities: Object.freeze(['text'] as const),
  }),
  Object.freeze({
    value: 'rerank',
    label: '重排序',
    inputModalities: Object.freeze(['text'] as const),
    outputModalities: Object.freeze(['text'] as const),
  }),
]);

/** 把插件模型槽投影成模型中心可编辑的用途；App 不解释任何具体插件用途。 */
export function modelPurposeOptionsOf(
  capabilities: readonly PurposeCapability[],
): readonly ModelPurposeOption[] {
  const options = new Map(CORE_MODEL_PURPOSE_OPTIONS.map((option) => [option.value, option]));
  for (const capability of capabilities) {
    for (const slot of capability.models ?? []) {
      for (const requirement of slot.requirements.anyOf) {
        if (options.has(requirement.purpose)) {
          continue;
        }
        options.set(
          requirement.purpose,
          Object.freeze({
            value: requirement.purpose,
            label: capability.title ?? '扩展用途',
            inputModalities: Object.freeze([...(requirement.inputModalities ?? ['text'])]),
            outputModalities: Object.freeze([...(requirement.outputModalities ?? ['text'])]),
          }),
        );
      }
    }
  }
  return Object.freeze([...options.values()]);
}

export function purposeOptionOf(
  purpose: string,
  options: readonly ModelPurposeOption[],
): ModelPurposeOption {
  return (
    options.find((option) => option.value === purpose) ?? {
      value: purpose,
      label: '扩展用途',
      inputModalities: ['text'],
      outputModalities: ['text'],
    }
  );
}
