import { WaitButton } from '@topos/ui/shared/ui/WaitButton.js';
import { Alert } from 'antd';
import { Button, Checkbox } from '@topos/ui/controls.js';
import { useState } from 'react';
import { AppModal } from '../../../shared/ui/AppOverlay.js';

import {
  type ListedModel,
  type ModelFactSource,
} from '@/platform/host/contracts/model-listings.js';
import { ESTIMATE_PREFIX, formatTokenCount, modalityLabel } from '../model/model-capability.js';
import { backfillChoicesOf, type BackfillField } from '../model/model-backfill.js';
import { FACT_SOURCE_LABELS, purposeLabelOf } from '../model/model-library.js';
import type { ModelPurposeOption } from '../model/model-purpose-options.js';
import { withReferenceConfirmation, type ModelAction } from './model-profile-update.js';
import styles from './model-center.module.css';

const FIELD_LABELS: Readonly<Record<BackfillField, string>> = {
  purpose: '用途',
  inputModalities: '可接收',
  outputModalities: '可生成',
  contextWindow: '上下文窗口',
  thinking: '思考设置',
};

function valueOf(
  model: ListedModel,
  field: BackfillField,
  options: readonly ModelPurposeOption[],
): string {
  const suggestion = model.suggestion;
  if (field === 'purpose') {
    return purposeLabelOf(suggestion?.purpose ?? '', options);
  }
  if (field === 'contextWindow') {
    const estimated = suggestion?.sources.contextWindow === 'canonical';
    return `${estimated ? ESTIMATE_PREFIX : ''}${formatTokenCount(suggestion?.contextWindow ?? 0)}`;
  }
  if (field === 'thinking') {
    return '按模型资料启用';
  }
  return (suggestion?.[field] ?? []).map(modalityLabel).join('、');
}

function sourceNote(source: ModelFactSource | undefined): string {
  if (source === undefined) {
    return '';
  }
  return source === 'canonical' ? '原厂资料，未经此提供商确认' : FACT_SOURCE_LABELS[source];
}

function initialChoices(models: readonly ListedModel[]): ReadonlySet<string> {
  return new Set(
    models.flatMap((model) =>
      backfillChoicesOf(model)
        .filter((choice) => choice.checked)
        .map((choice) => `${model.id}:${choice.field}`),
    ),
  );
}

export function ModelBackfillDialog(props: {
  models: readonly ListedModel[];
  purposeOptions: readonly ModelPurposeOption[];
  run: ModelAction;
  onClose: () => void;
}) {
  const [checked, setChecked] = useState(() => initialChoices(props.models));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const toggle = (key: string, value: boolean) => {
    const next = new Set(checked);
    if (value) {
      next.add(key);
    } else {
      next.delete(key);
    }
    setChecked(next);
  };
  const submit = () => {
    /*
     * 每个模型都带上 `knowledge`：那部分只是展示资料，不改运行行为，所以不进勾选项。
     * 用户没勾选的字段宿主不写，并记为已忽略，提示条不再为它们出现。
     */
    const items = props.models.map((model) => {
      const choices = backfillChoicesOf(model).map((choice) => choice.field);
      const fields = choices.filter((field) => checked.has(`${model.id}:${field}`));
      return {
        profileId: model.id,
        fields: ['knowledge', ...fields],
        dismissed: choices.filter((field) => !fields.includes(field)),
      };
    });
    setBusy(true);
    setError('');
    void withReferenceConfirmation((confirmed) =>
      props.run('model.profile.apply-knowledge', {
        items,
        ...(confirmed === undefined ? {} : { confirmedIncompatibleReferences: confirmed }),
      }),
    )
      .then((applied) => {
        if (applied) {
          props.onClose();
        }
      })
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)))
      .finally(() => setBusy(false));
  };
  return (
    <AppModal
      open
      width={680}
      title="补全模型资料"
      onCancel={props.onClose}
      footer={[
        <Button key="cancel" onClick={props.onClose}>
          取消
        </Button>,
        <WaitButton
          key="apply"
          type="primary"
          waiting={busy}
          disabled={busy}
          data-model-backfill-apply="true"
          onClick={submit}
        >
          写入所选资料
        </WaitButton>,
      ]}
    >
      <div className={styles.backfill} data-model-backfill="true">
        <p className={styles.hint}>
          只写入勾选的内容，您手动填写的内容不会被覆盖。来自原厂或根据名称判断的内容默认不勾选；写入上下文窗口后，自动压缩的时机会随之改变。
        </p>
        {error === '' ? null : (
          <Alert
            type="error"
            showIcon
            title="无法写入模型资料"
            description={`${error} 现有设置未改变，请稍后重试。`}
            data-model-backfill-error="true"
          />
        )}
        {props.models.map((model) => {
          const choices = backfillChoicesOf(model);
          return (
            <section key={model.id} data-model-backfill-model={model.id}>
              <h4 className={styles.detailHead}>
                {model.displayName}
                <small className={styles.rowSub}> {model.channelDisplayName}</small>
              </h4>
              {choices.length === 0 ? (
                <p className={styles.hint}>补全最大输出、工具调用等展示资料。</p>
              ) : null}
              {choices.map((choice) => {
                const key = `${model.id}:${choice.field}`;
                return (
                  <div key={key} className={styles.backfillRow}>
                    <Checkbox
                      data-model-backfill-field={key}
                      checked={checked.has(key)}
                      onChange={(event) => toggle(key, event.target.checked)}
                    >
                      {FIELD_LABELS[choice.field]}：
                      {valueOf(model, choice.field, props.purposeOptions)}
                    </Checkbox>
                    <span className={styles.factRowSource}>{sourceNote(choice.source)}</span>
                  </div>
                );
              })}
            </section>
          );
        })}
      </div>
    </AppModal>
  );
}
