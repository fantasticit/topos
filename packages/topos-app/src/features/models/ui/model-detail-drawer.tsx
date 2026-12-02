import { SettingsRow } from '@topos/ui/v6.js';
import { WaitButton } from '@topos/ui/shared/ui/WaitButton.js';
import { Alert, ConfigProvider } from 'antd';
import { Button } from '@topos/ui/controls.js';
import { useState } from 'react';
import { AppDrawer } from '../../../shared/ui/AppOverlay.js';

import {
  type ListedModel,
  type ModelFactSource,
} from '@/platform/host/contracts/model-listings.js';
import type { DefaultModelSelection } from '../application/use-default-model-selection.js';
import {
  ESTIMATE_PREFIX,
  isEstimated,
  modalityLabel,
  thinkingFactsLabel,
  thinkingSupport,
} from '../model/model-capability.js';
import { MAIN_MODEL_REQUIREMENTS, isListedModelCompatible } from '../model/model-compatibility.js';
import { FACT_SOURCE_LABELS, purposeLabelOf } from '../model/model-library.js';
import type { ModelPurposeOption } from '../model/model-purpose-options.js';
import styles from './model-center.module.css';

/** 抽屉入场用规范给的 220ms；缓动由 antd 决定，退场时长也跟它走。 */
const DRAWER_MOTION = { token: { motionDurationSlow: '0.22s' } };

function fullNumber(value: number | undefined, source: ModelFactSource | undefined): string {
  return value === undefined
    ? '—'
    : `${isEstimated(source) ? ESTIMATE_PREFIX : ''}${value.toLocaleString('en-US')}`;
}

function thinkingFact(model: ListedModel): string {
  const facts = model.knowledge?.thinking;
  const enabled = model.thinking !== undefined && model.thinking.kind !== 'fixed';
  if (facts !== undefined) {
    return `${thinkingFactsLabel(facts)} · ${enabled ? '已启用' : '未启用'}`;
  }
  if (enabled) {
    return '已配置';
  }
  return thinkingSupport(facts, model.knowledge?.sources.thinking) === 'unsupported'
    ? '不支持'
    : '—';
}

function toolCallsFact(model: ListedModel): string {
  const value = model.knowledge?.toolCalls;
  if (value === undefined) {
    return '—';
  }
  return value ? '支持' : '不支持';
}

function FactRow(props: { label: string; value: string; source?: string | undefined }) {
  return (
    <div data-model-detail-fact={props.label}>
      <SettingsRow
        density="compact"
        title={<span className={styles.factRowLabel}>{props.label}</span>}
      >
        <span className={styles.factRowValue}>{props.value}</span>
        <span className={styles.factRowSource}>{props.source ?? ''}</span>
      </SettingsRow>
    </div>
  );
}

function sourceLabel(model: ListedModel, field: string, hasValue: boolean): string | undefined {
  const source = model.knowledge?.sources[field];
  if (source !== undefined) {
    return FACT_SOURCE_LABELS[source];
  }
  return hasValue ? FACT_SOURCE_LABELS.manual : undefined;
}

function hasEstimates(model: ListedModel): boolean {
  return Object.values(model.knowledge?.sources ?? {}).some((source) => source === 'canonical');
}

function parameterSummary(model: ListedModel): string {
  const entries = Object.entries(model.defaults).filter(([key]) => key !== 'purpose');
  return entries.length === 0
    ? '未设置，由模型服务决定'
    : entries.map(([key, value]) => `${key} ${String(value)}`).join(' · ');
}

export function ModelDetailDrawer(props: {
  model: ListedModel | undefined;
  currentModelId: string | null;
  purposeOptions: readonly ModelPurposeOption[];
  selection: DefaultModelSelection;
  disabled: boolean;
  onClose: () => void;
  onClosed: (modelId: string) => void;
  onEdit: (model: ListedModel) => void;
  onApply: (model: ListedModel) => void;
}) {
  /* 退场动画期间 `model` 已是 undefined，留一份最后的内容，否则抽屉先空再滑走。 */
  const [last, setLast] = useState(props.model);
  if (props.model !== undefined && props.model !== last) {
    setLast(props.model);
  }
  const model = props.model ?? last;
  return (
    <ConfigProvider theme={DRAWER_MOTION}>
      <AppDrawer
        open={props.model !== undefined}
        placement="right"
        mask={false}
        size={432}
        rootClassName={styles.detailRoot ?? ''}
        closable={{ 'aria-label': '关闭详情', placement: 'end' }}
        title={
          model === undefined ? null : (
            <div>
              <div className={styles.detailTitle}>
                {model.displayName}
                <span className={styles.defaultMark}>
                  {purposeLabelOf(model.purpose, props.purposeOptions)}
                </span>
              </div>
              <div className={styles.rowSub}>
                {model.channelDisplayName} ·{' '}
                <span className={styles.mono}>{model.remoteModelId}</span>
              </div>
            </div>
          )
        }
        onClose={props.onClose}
        afterOpenChange={(open) => {
          if (!open && last !== undefined) {
            props.onClosed(last.id);
          }
        }}
      >
        {model === undefined ? null : <DetailBody {...props} model={model} />}
      </AppDrawer>
    </ConfigProvider>
  );
}

function DetailBody(props: {
  model: ListedModel;
  currentModelId: string | null;
  selection: DefaultModelSelection;
  disabled: boolean;
  onEdit: (model: ListedModel) => void;
  onApply: (model: ListedModel) => void;
}) {
  const { model } = props;
  const knowledge = model.knowledge;
  const canDefault =
    props.currentModelId !== model.id && isListedModelCompatible(model, MAIN_MODEL_REQUIREMENTS);
  const modalities = (values: readonly ListedModel['inputModalities'][number][]) =>
    values.map(modalityLabel).join('、');
  const thinkingUnused =
    knowledge?.sources.thinking === 'canonical' && model.thinking === undefined;
  return (
    <div className={styles.detail} data-model-detail={model.id}>
      {hasEstimates(model) ? (
        <Alert
          type="warning"
          showIcon
          data-model-detail-estimate="true"
          title="此提供商未返回模型资料"
          description={`带 ≈ 的数值来自原厂同名模型，实际上限以「${model.channelDisplayName}」为准。`}
        />
      ) : null}
      <section>
        <h4 className={styles.detailHead}>能力</h4>
        <FactRow
          label={model.purpose === 'embedding' ? '输入上限' : '上下文窗口'}
          value={fullNumber(model.contextWindow, knowledge?.sources.contextWindow)}
          source={sourceLabel(model, 'contextWindow', model.contextWindow !== undefined)}
        />
        {knowledge?.dimensions === undefined ? (
          <FactRow
            label="最大输出"
            value={fullNumber(knowledge?.maxOutputTokens, knowledge?.sources.maxOutputTokens)}
            source={sourceLabel(model, 'maxOutputTokens', false)}
          />
        ) : (
          <FactRow
            label="向量维度"
            value={String(knowledge.dimensions)}
            source={sourceLabel(model, 'dimensions', false)}
          />
        )}
        <FactRow
          label="思考"
          value={thinkingFact(model)}
          source={sourceLabel(model, 'thinking', false)}
        />
        <FactRow
          label="工具调用"
          value={toolCallsFact(model)}
          source={sourceLabel(model, 'toolCalls', false)}
        />
        <FactRow
          label="可接收"
          value={modalities(model.inputModalities)}
          source={sourceLabel(model, 'inputModalities', false)}
        />
        <FactRow
          label="可生成"
          value={modalities(model.outputModalities)}
          source={sourceLabel(model, 'outputModalities', false)}
        />
        <div className={styles.detailActions}>
          <Button
            size="small"
            data-model-edit={model.id}
            disabled={props.disabled}
            onClick={() => props.onEdit(model)}
          >
            修改
          </Button>
          {model.suggestion === undefined ? null : (
            <Button
              size="small"
              disabled={props.disabled}
              data-model-apply={model.id}
              onClick={() => props.onApply(model)}
            >
              补全资料
            </Button>
          )}
        </div>
      </section>
      {thinkingUnused ? (
        <section>
          <h4 className={styles.detailHead}>思考设置</h4>
          <p className={styles.hint}>原厂的思考参数在此提供商上未经验证，因此不会自动启用。</p>
          <Button size="small" onClick={() => props.onEdit(model)}>
            配置思考
          </Button>
        </section>
      ) : null}
      <section>
        <h4 className={styles.detailHead}>使用情况</h4>
        <p className={styles.hint} data-model-usage="true">
          {model.references.length === 0 ? '未被任何功能使用' : model.references.join('、')}
        </p>
        {canDefault ? (
          <WaitButton
            size="small"
            data-model-select-default={model.id}
            disabled={props.selection.disabled}
            waiting={props.selection.pendingId === model.id}
            onClick={() => props.selection.select(model.id)}
          >
            设为默认对话模型
          </WaitButton>
        ) : null}
      </section>
      <section>
        <h4 className={styles.detailHead}>生成参数</h4>
        <p className={styles.hint}>{parameterSummary(model)}</p>
      </section>
    </div>
  );
}
