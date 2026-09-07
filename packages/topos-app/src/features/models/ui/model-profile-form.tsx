import { Alert, Button, Checkbox, Form, Input, InputNumber, Select } from 'antd';
import { ChevronRight, RotateCcw } from 'lucide-react';
import { useId, type ReactNode } from 'react';
import { validateThinking, type ThinkingConfig } from '@topos/core/thinking';
import { ModelThinkingFields } from './ModelThinkingFields.js';

import { type ListedModel, type ModelModality } from '@/platform/host/contracts/model-listings.js';
import styles from './model-profile-form.module.css';

export type EditablePurpose = Exclude<ListedModel['purpose'], 'unclassified'>;

export interface ProfileDraft {
  readonly thinkingInvalid?: boolean;
  readonly thinking?: ThinkingConfig | undefined;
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
    ...(model.thinking === undefined ? {} : { thinking: model.thinking }),
    ...(model.thinkingInvalid === undefined ? {} : { thinkingInvalid: model.thinkingInvalid }),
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
    thinking: purpose === 'chat' ? draft.thinking : undefined,
    thinkingInvalid: purpose === 'chat' && draft.thinkingInvalid === true,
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
    validDefaults(draft) &&
    validThinkingDraft(draft.thinking, draft.thinkingInvalid)
  );
}

function positiveIntegerOrEmpty(value: number | undefined): boolean {
  return value === undefined || (Number.isInteger(value) && value > 0);
}

function validThinkingDraft(config: ThinkingConfig | undefined, invalid?: boolean): boolean {
  if (config === undefined) {
    return invalid !== true;
  }
  try {
    validateThinking(config);
    return true;
  } catch {
    return false;
  }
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
  const formId = useId();
  const idOf = (field: string) => `${formId}-${field}`;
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
    <Form layout="vertical" className={styles.profileForm ?? ''}>
      <FormSection title="基本信息" description="用于识别远端模型及区分同一模型的不同配置。">
        <Form.Item label="模型 ID" htmlFor={idOf('remote-model-id')} required>
          <Input
            id={idOf('remote-model-id')}
            data-model-remote-id="true"
            readOnly={props.remoteIdReadOnly}
            value={props.value.remoteModelId}
            onChange={(event) => set('remoteModelId', event.target.value)}
          />
        </Form.Item>
        <div className={styles.profileGrid}>
          <Form.Item label="配置名称" htmlFor={idOf('display-name')} required>
            <Input
              id={idOf('display-name')}
              data-model-display-name="true"
              value={props.value.displayName}
              onChange={(event) => set('displayName', event.target.value)}
            />
          </Form.Item>
          <Form.Item label="模型类型" htmlFor={idOf('purpose')} required>
            <Select
              id={idOf('purpose')}
              data-model-purpose="true"
              value={props.value.purpose}
              options={[...PURPOSE_OPTIONS]}
              onChange={(purpose: EditablePurpose) =>
                props.onChange(withPurpose(props.value, purpose))
              }
            />
          </Form.Item>
        </div>
      </FormSection>

      <FormSection title="输入与输出" description="声明该配置可接收和生成的内容类型。">
        <div className={styles.modalityGrid}>
          {/*
           * **不标必填星。**
           *
           * 这两组各自已经有默认值（选了"文本"），用户什么都不做也能保存。红星在表单里
           * 的意思是"不填就过不去"，标在一个已经填好的东西上，只会让人回头找哪里还没填。
           * 真正必填的是上面那三格——星号留给它们，才有区分力。
           */}
          <Form.Item label={<span id={idOf('input-modalities-label')}>可接收</span>}>
            <Checkbox.Group
              aria-labelledby={idOf('input-modalities-label')}
              className={styles.modalityChoices ?? ''}
              data-model-input-modalities="true"
              value={[...props.value.inputModalities]}
              options={[...MODALITY_OPTIONS]}
              onChange={(value) => set('inputModalities', value as ModelModality[])}
            />
          </Form.Item>
          <Form.Item label={<span id={idOf('output-modalities-label')}>可生成</span>}>
            <Checkbox.Group
              aria-labelledby={idOf('output-modalities-label')}
              className={styles.modalityChoices ?? ''}
              data-model-output-modalities="true"
              value={[...props.value.outputModalities]}
              options={[...MODALITY_OPTIONS]}
              onChange={(value) => set('outputModalities', value as ModelModality[])}
            />
          </Form.Item>
        </div>
      </FormSection>

      {props.value.purpose === 'chat' && (
        <FormSection title="思考设置" description="按当前模型支持的方式配置。">
          {props.value.thinkingInvalid === true && (
            <Alert type="error" showIcon title="思考配置无法读取，请重新选择配置方式并保存。" />
          )}
          <ModelThinkingFields
            value={props.value.thinking}
            onChange={(value) =>
              props.onChange({ ...props.value, thinking: value, thinkingInvalid: false })
            }
          />
        </FormSection>
      )}

      <details className={styles.advancedSettings} open>
        <summary>
          {/*
           * 折叠指示器用真实图标，不用 CSS 伪元素拼。
           *
           * 伪元素那一版试过三种写法（字符旋转、负外边距、绝对定位），每一种都在
           * "标题对齐"与"箭头看得见"之间二选一：挂到左缘外面就落在内容区之外渲染不出来，
           * 留在流里又把标题推离下方字段的那条竖线。真实元素没有这个两难——它正常占位，
           * 而下方内容用等量的左内边距跟上，折叠区内部因此对齐，图标也始终在。
           */}
          <ChevronRight size={14} className={styles.advancedCaret ?? ''} aria-hidden="true" />
          {/*
           * 两段文字包成一组，图标与**这一组**对齐，而不是与整行对齐。
           *
           * 行盒有 36px 的最小高度，比文字本身高；图标若直接居中于行盒，就会比文字低
           * 一截（实测 7px）——而两段文字之间又必须按基线排（字号不同，基线对齐才读得
           * 整齐）。两种对齐方式没法在同一层同时成立，所以分成两层：组内按基线，
           * 图标与组按中心。
           */}
          <span className={styles.advancedLabel ?? ''}>
            <span>高级设置</span>
            <span>未填写的参数由模型服务决定</span>
          </span>
        </summary>
        <div className={styles.advancedContent}>
          <div className={styles.advancedHeading}>
            <div>
              <h4>生成参数</h4>
              <p>控制模型输出；留空时使用服务端默认值。</p>
            </div>
            <Button
              type="text"
              size="small"
              icon={<RotateCcw size={14} />}
              data-model-clear-defaults="true"
              disabled={!hasCustomDefaults(defaults)}
              onClick={() => set('defaults', { purpose: props.value.purpose })}
            >
              清除自定义值
            </Button>
          </div>
          <div className={styles.parameterGrid}>
            <PurposeDefaults idPrefix={formId} value={props.value} onChange={setDefault} />
          </div>
          <div className={styles.advancedDivider} />
          <div className={styles.advancedHeading}>
            <div>
              <h4>服务限制</h4>
              <p>用于容量校验和请求频率控制。</p>
            </div>
          </div>
          <div className={styles.limitGrid}>
            <Form.Item label="上下文窗口" htmlFor={idOf('context-window')}>
              <InputNumber
                id={idOf('context-window')}
                data-model-context-window="true"
                min={1}
                precision={0}
                suffix="token"
                value={props.value.contextWindow ?? null}
                onChange={(value) =>
                  set('contextWindow', typeof value === 'number' ? value : undefined)
                }
              />
            </Form.Item>
            <Form.Item label="每分钟请求上限" htmlFor={idOf('rpm-limit')}>
              <InputNumber
                id={idOf('rpm-limit')}
                data-model-rpm-limit="true"
                min={1}
                precision={0}
                suffix="次/分钟"
                value={props.value.rpmLimit ?? null}
                onChange={(value) => set('rpmLimit', typeof value === 'number' ? value : undefined)}
              />
            </Form.Item>
          </div>
        </div>
      </details>
    </Form>
  );
}

function FormSection(props: { title: string; description: string; children: ReactNode }) {
  return (
    <section className={styles.profileSection}>
      <header className={styles.profileSectionHead}>
        <h4>{props.title}</h4>
        <p>{props.description}</p>
      </header>
      {props.children}
    </section>
  );
}

function hasCustomDefaults(defaults: Readonly<Record<string, unknown>>): boolean {
  return Object.keys(defaults).some((key) => key !== 'purpose');
}

function PurposeDefaults(props: {
  idPrefix: string;
  value: ProfileDraft;
  onChange: (key: string, value: unknown) => void;
}) {
  const defaults = props.value.defaults;
  if (props.value.purpose === 'chat') {
    return (
      <>
        <Form.Item
          label="随机性（Temperature）"
          htmlFor={`${props.idPrefix}-temperature`}
          extra="取值范围：0–2"
        >
          <InputNumber
            id={`${props.idPrefix}-temperature`}
            data-model-temperature="true"
            min={0}
            max={2}
            step={0.1}
            value={(defaults.temperature as number | undefined) ?? null}
            onChange={(value) => props.onChange('temperature', value)}
          />
        </Form.Item>
        <Form.Item
          label="采样范围（Top P）"
          htmlFor={`${props.idPrefix}-top-p`}
          extra="取值范围：0–1"
        >
          <InputNumber
            id={`${props.idPrefix}-top-p`}
            data-model-top-p="true"
            min={0}
            max={1}
            step={0.1}
            value={(defaults.topP as number | undefined) ?? null}
            onChange={(value) => props.onChange('topP', value)}
          />
        </Form.Item>
        <Form.Item
          label="最大输出长度"
          htmlFor={`${props.idPrefix}-max-output-tokens`}
          extra="必须为正整数"
        >
          <InputNumber
            id={`${props.idPrefix}-max-output-tokens`}
            data-model-max-output-tokens="true"
            min={1}
            precision={0}
            suffix="token"
            value={(defaults.maxOutputTokens as number | undefined) ?? null}
            onChange={(value) => props.onChange('maxOutputTokens', value)}
          />
        </Form.Item>
      </>
    );
  }
  if (props.value.purpose === 'embedding') {
    return (
      <Form.Item label="向量维度" htmlFor={`${props.idPrefix}-dimensions`}>
        <InputNumber
          id={`${props.idPrefix}-dimensions`}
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
      <Form.Item label="默认图像尺寸" htmlFor={`${props.idPrefix}-default-size`}>
        <Input
          id={`${props.idPrefix}-default-size`}
          data-model-default-size="true"
          value={defaults.defaultSize as string | undefined}
          onChange={(event) => props.onChange('defaultSize', event.target.value)}
        />
      </Form.Item>
    );
  }
  return null;
}
