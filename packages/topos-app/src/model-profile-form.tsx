import { Form, Input, InputNumber, Select } from 'antd';

import type { ListedModel, ModelModality } from './live-state.js';

export type EditablePurpose = Exclude<ListedModel['purpose'], 'unclassified'>;

export interface ProfileDraft {
  readonly channelId: string;
  readonly displayName: string;
  readonly remoteModelId: string;
  readonly purpose: EditablePurpose;
  readonly inputModalities: readonly ModelModality[];
  readonly outputModalities: readonly ModelModality[];
  readonly defaults: Readonly<Record<string, unknown>>;
  readonly fillUsage: readonly string[];
  readonly contextWindow?: number | undefined;
  readonly rpmLimit?: number | undefined;
  readonly usageScope?: string | undefined;
}

const PURPOSE_OPTIONS = [
  { value: 'chat', label: '对话' },
  { value: 'embedding', label: '向量嵌入' },
  { value: 'rerank', label: '重排序' },
  { value: 'image-generation', label: '图像生成' },
] as const;

const MODALITY_OPTIONS = [
  { value: 'text', label: '文本' },
  { value: 'image', label: '图像' },
  { value: 'audio', label: '音频' },
  { value: 'video', label: '视频' },
] as const;

export function defaultModalities(purpose: EditablePurpose): {
  input: readonly ModelModality[];
  output: readonly ModelModality[];
} {
  return purpose === 'image-generation'
    ? { input: ['text'], output: ['image'] }
    : { input: ['text'], output: ['text'] };
}

export function emptyProfileDraft(channelId: string, remoteModelId = ''): ProfileDraft {
  return {
    channelId,
    displayName: remoteModelId,
    remoteModelId,
    purpose: 'chat',
    inputModalities: ['text'],
    outputModalities: ['text'],
    defaults: { purpose: 'chat' },
    fillUsage: [],
  };
}

export function profileDraftOf(model: ListedModel): ProfileDraft {
  const purpose = model.purpose === 'unclassified' ? 'chat' : model.purpose;
  return {
    channelId: model.channelId,
    displayName: model.displayName,
    remoteModelId: model.remoteModelId,
    purpose,
    inputModalities: model.inputModalities,
    outputModalities: model.outputModalities,
    defaults: { ...model.defaults, purpose },
    fillUsage: model.fillUsage ?? [],
    ...(model.contextWindow === undefined ? {} : { contextWindow: model.contextWindow }),
    ...(model.rpmLimit === undefined ? {} : { rpmLimit: model.rpmLimit }),
    ...(model.usageScope === undefined ? {} : { usageScope: model.usageScope }),
  };
}

export function withPurpose(draft: ProfileDraft, purpose: EditablePurpose): ProfileDraft {
  const modalities = defaultModalities(purpose);
  return {
    ...draft,
    purpose,
    inputModalities: modalities.input,
    outputModalities: modalities.output,
    defaults: { purpose },
  };
}

export function validProfileDraft(draft: ProfileDraft): boolean {
  return (
    draft.displayName.trim() !== '' &&
    draft.remoteModelId.trim() !== '' &&
    draft.inputModalities.length > 0 &&
    draft.outputModalities.length > 0 &&
    positiveIntegerOrEmpty(draft.contextWindow) &&
    positiveIntegerOrEmpty(draft.rpmLimit) &&
    validDefaults(draft)
  );
}

function positiveIntegerOrEmpty(value: number | undefined): boolean {
  return value === undefined || (Number.isInteger(value) && value > 0);
}

function numberInRangeOrEmpty(value: unknown, minimum: number, maximum: number): boolean {
  return (
    value === undefined ||
    (typeof value === 'number' && Number.isFinite(value) && value >= minimum && value <= maximum)
  );
}

function validDefaults(draft: ProfileDraft): boolean {
  const defaults = draft.defaults;
  if (defaults.purpose !== draft.purpose) {
    return false;
  }
  if (draft.purpose === 'chat') {
    return (
      numberInRangeOrEmpty(defaults.temperature, 0, 2) &&
      numberInRangeOrEmpty(defaults.topP, 0, 1) &&
      positiveIntegerOrEmpty(defaults.maxOutputTokens as number | undefined)
    );
  }
  if (draft.purpose === 'embedding') {
    return positiveIntegerOrEmpty(defaults.dimensions as number | undefined);
  }
  if (draft.purpose === 'image-generation') {
    return (
      defaults.defaultSize === undefined ||
      (typeof defaults.defaultSize === 'string' && defaults.defaultSize.trim() !== '')
    );
  }
  return true;
}

export function ProfileFields(props: {
  value: ProfileDraft;
  onChange: (value: ProfileDraft) => void;
  remoteIdReadOnly?: boolean | undefined;
}) {
  const set = <K extends keyof ProfileDraft>(key: K, value: ProfileDraft[K]) => {
    props.onChange({ ...props.value, [key]: value });
  };
  const defaults = props.value.defaults;
  const setDefault = (key: string, value: unknown) => {
    const next: Record<string, unknown> = { ...defaults, purpose: props.value.purpose };
    if (value === null || value === undefined || value === '') {
      delete next[key];
    } else {
      next[key] = value;
    }
    set('defaults', next);
  };
  return (
    <Form layout="vertical">
      <Form.Item label="远端模型标识" required>
        <Input
          data-model-remote-id="true"
          readOnly={props.remoteIdReadOnly}
          value={props.value.remoteModelId}
          onChange={(event) => set('remoteModelId', event.target.value)}
        />
      </Form.Item>
      <Form.Item label="配置别名" required>
        <Input
          data-model-display-name="true"
          value={props.value.displayName}
          onChange={(event) => set('displayName', event.target.value)}
        />
      </Form.Item>
      <Form.Item label="用途" required>
        <Select
          data-model-purpose="true"
          value={props.value.purpose}
          options={[...PURPOSE_OPTIONS]}
          onChange={(purpose: EditablePurpose) => props.onChange(withPurpose(props.value, purpose))}
        />
      </Form.Item>
      <Form.Item label="输入模态" required>
        <Select
          mode="multiple"
          value={[...props.value.inputModalities]}
          options={[...MODALITY_OPTIONS]}
          onChange={(value: ModelModality[]) => set('inputModalities', value)}
        />
      </Form.Item>
      <Form.Item label="输出模态" required>
        <Select
          mode="multiple"
          value={[...props.value.outputModalities]}
          options={[...MODALITY_OPTIONS]}
          onChange={(value: ModelModality[]) => set('outputModalities', value)}
        />
      </Form.Item>
      <Form.Item label="上下文窗口（token）">
        <InputNumber
          data-model-context-window="true"
          min={1}
          precision={0}
          value={props.value.contextWindow ?? null}
          onChange={(value) => set('contextWindow', typeof value === 'number' ? value : undefined)}
        />
      </Form.Item>
      <Form.Item label="每分钟请求数上限">
        <InputNumber
          data-model-rpm-limit="true"
          min={1}
          precision={0}
          value={props.value.rpmLimit ?? null}
          onChange={(value) => set('rpmLimit', typeof value === 'number' ? value : undefined)}
        />
      </Form.Item>
      <PurposeDefaults value={props.value} onChange={setDefault} />
    </Form>
  );
}

function PurposeDefaults(props: {
  value: ProfileDraft;
  onChange: (key: string, value: unknown) => void;
}) {
  const defaults = props.value.defaults;
  if (props.value.purpose === 'chat') {
    return (
      <>
        <Form.Item label="温度">
          <InputNumber
            data-model-temperature="true"
            min={0}
            max={2}
            value={(defaults.temperature as number | undefined) ?? null}
            onChange={(value) => props.onChange('temperature', value)}
          />
        </Form.Item>
        <Form.Item label="Top P">
          <InputNumber
            data-model-top-p="true"
            min={0}
            max={1}
            step={0.1}
            value={(defaults.topP as number | undefined) ?? null}
            onChange={(value) => props.onChange('topP', value)}
          />
        </Form.Item>
        <Form.Item label="最大输出 token">
          <InputNumber
            data-model-max-output-tokens="true"
            min={1}
            precision={0}
            value={(defaults.maxOutputTokens as number | undefined) ?? null}
            onChange={(value) => props.onChange('maxOutputTokens', value)}
          />
        </Form.Item>
      </>
    );
  }
  if (props.value.purpose === 'embedding') {
    return (
      <Form.Item label="向量维度">
        <InputNumber
          data-model-dimensions="true"
          min={1}
          precision={0}
          value={(defaults.dimensions as number | undefined) ?? null}
          onChange={(value) => props.onChange('dimensions', value)}
        />
      </Form.Item>
    );
  }
  if (props.value.purpose === 'image-generation') {
    return (
      <Form.Item label="默认图像尺寸">
        <Input
          data-model-default-size="true"
          value={defaults.defaultSize as string | undefined}
          onChange={(event) => props.onChange('defaultSize', event.target.value)}
        />
      </Form.Item>
    );
  }
  return null;
}
