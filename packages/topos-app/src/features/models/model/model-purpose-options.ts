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

/**
 * 资料库能识别、但目前没有功能使用的类型。可以添加，只是归入「其他」组。
 *
 * 不进 `CORE_MODEL_PURPOSE_OPTIONS`：那张表是「能被选来干活的用途」，而这几类选了也不会
 * 有任何调用方。标签由平台提供，因为声明它们的插件此刻不存在。
 */
export const IDLE_MODEL_PURPOSE_OPTIONS: readonly ModelPurposeOption[] = Object.freeze(
  (
    [
      ['image', '图像', ['text'], ['image']],
      ['video', '视频', ['text'], ['video']],
      ['speech', '语音合成', ['text'], ['audio']],
      ['transcription', '语音转写', ['audio'], ['text']],
      ['realtime', '实时语音', ['text', 'audio'], ['text', 'audio']],
    ] as const
  ).map(([value, label, inputModalities, outputModalities]) =>
    Object.freeze({ value, label, inputModalities, outputModalities }),
  ),
);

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
    options.find((option) => option.value === purpose) ??
    IDLE_MODEL_PURPOSE_OPTIONS.find((option) => option.value === purpose) ?? {
      value: purpose,
      label: '扩展用途',
      inputModalities: ['text'],
      outputModalities: ['text'],
    }
  );
}

/** 这个用途当前有没有功能在用：有列入选项表的才算，闲置表与未知键都算没有。 */
export function purposeHasConsumer(
  purpose: string,
  options: readonly ModelPurposeOption[],
): boolean {
  return options.some((option) => option.value === purpose);
}
