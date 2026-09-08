import { Alert, Select } from 'antd';
import { useState } from 'react';

import { capabilityBlockLabelOf } from '@/features/capabilities/model/capability-label.js';
import { groupedModelOptions, isListedModelCompatible } from '@/features/models/model/index.js';
import { type CapabilityRow } from '@/platform/host/contracts/capability-listings.js';
import { type ListedModel } from '@/platform/host/contracts/model-listings.js';
import { AppModal } from '@/shared/ui/AppOverlay.js';
import { toneOfName } from '@/shared/lib/agent-identity.js';
import { CapabilityGlyph } from './capability-identity.js';
import styles from './capability-pane.module.css';

type ModelSelection = Readonly<Record<string, string | null>>;

export function CapabilityModelDialog(props: {
  open: boolean;
  block: CapabilityRow;
  models: readonly ListedModel[];
  onClose: () => void;
  afterClose: () => void;
  onSetModel?:
    ((id: string, key: string, profileId: string | null) => boolean | Promise<boolean>) | undefined;
}) {
  const slots = props.block.models ?? [];
  const [draft, setDraft] = useState<ModelSelection>(() =>
    Object.fromEntries(slots.map((slot) => [slot.key, slot.profileId])),
  );
  const [saving, setSaving] = useState(false);
  const editable = props.onSetModel !== undefined;
  const dirty = slots.some((slot) => (draft[slot.key] ?? null) !== slot.profileId);
  const invalid = slots.some((slot) => {
    const selected = draft[slot.key] ?? null;
    return (
      selected !== null &&
      !props.models.some(
        (model) => model.id === selected && isListedModelCompatible(model, slot.requirements),
      )
    );
  });
  const save = async (): Promise<void> => {
    if (!props.onSetModel) {
      return;
    }
    setSaving(true);
    try {
      for (const slot of slots) {
        const selected = draft[slot.key] ?? null;
        if (selected !== slot.profileId) {
          const saved = await props.onSetModel(props.block.id, slot.key, selected);
          if (!saved) {
            return;
          }
        }
      }
      props.onClose();
    } finally {
      setSaving(false);
    }
  };
  return (
    <AppModal
      open={props.open}
      width={480}
      title={
        <span className={styles.dialogTitle}>
          <span className={styles.dialogIcon} data-tone={toneOfName(props.block.id)}>
            <CapabilityGlyph id={props.block.id} size={18} />
          </span>
          <span>
            <strong>{capabilityBlockLabelOf(props.block.id)} · 模型配置</strong>
            <small>{props.block.packageName}</small>
          </span>
        </span>
      }
      onCancel={() => {
        if (!saving) {
          props.onClose();
        }
      }}
      afterClose={props.afterClose}
      closable={!saving}
      keyboard={!saving}
      mask={{ closable: !saving }}
      {...(editable
        ? {
            onOk: save,
            okText: '保存',
            cancelText: '取消',
            confirmLoading: saving,
            okButtonProps: {
              'data-capability-model-save': 'true',
              disabled: !dirty || invalid,
            },
            cancelButtonProps: {
              'data-capability-model-cancel': 'true',
              disabled: saving,
            },
          }
        : { footer: null })}
      destroyOnHidden
    >
      <div className={styles.modelDialog} data-capability-model-dialog={props.block.id}>
        {slots.map((slot) => (
          <ModelSlot
            key={slot.key}
            slot={slot}
            models={props.models}
            value={draft[slot.key] ?? null}
            editable={editable}
            onChange={(value) => setDraft((current) => ({ ...current, [slot.key]: value }))}
          />
        ))}
        <Alert type="info" showIcon title="配置将在下一次运行时生效，当前任务不会中途切换模型。" />
      </div>
    </AppModal>
  );
}

function ModelSlot(props: {
  slot: NonNullable<CapabilityRow['models']>[number];
  models: readonly ListedModel[];
  value: string | null;
  editable: boolean;
  onChange: (value: string | null) => void;
}) {
  const compatible = props.models.filter((model) =>
    isListedModelCompatible(model, props.slot.requirements),
  );
  const assigned = props.models.find((model) => model.id === props.value);
  const incompatible =
    assigned !== undefined && !isListedModelCompatible(assigned, props.slot.requirements);
  const options = [
    ...groupedModelOptions(compatible),
    ...(incompatible
      ? [
          {
            label: '当前指派（不兼容）',
            options: [{ value: assigned.id, label: assigned.displayName, disabled: true }],
          },
        ]
      : []),
  ];
  return (
    <label className={styles.slot} data-capability-model-slot={props.slot.key}>
      <span className={styles.slotLabel}>{props.slot.label}</span>
      <Select
        allowClear
        disabled={!props.editable}
        placeholder="选择一个模型配置"
        notFoundContent={
          incompatible
            ? '当前指派与此功能不兼容。请清除指派，或在「设置 → 模型」中配置兼容模型。'
            : '尚无兼容的模型配置。请先在「设置 → 模型」中添加。'
        }
        data-capability-model-select={props.slot.key}
        data-capability-model-current={props.slot.profileId ?? ''}
        value={assigned?.id}
        options={options}
        onChange={(value: string | undefined) => props.onChange(value ?? null)}
      />
      {incompatible ? (
        <span className={styles.slotHint} data-capability-model-incompatible="true">
          当前指派不再兼容此功能，请重新选择或清除。
        </span>
      ) : null}
      {props.slot.hint === undefined ? null : (
        <span className={styles.slotHint}>{props.slot.hint}</span>
      )}
    </label>
  );
}
