import { Select } from 'antd';

import { groupedModelOptions, isListedModelCompatible } from '@/features/models/model/index.js';
import { type CapabilityRow } from '@/platform/host/contracts/capability-listings.js';
import { type ListedModel } from '@/platform/host/contracts/model-listings.js';
import styles from './capability-pane.module.css';

/** 一个模型槽的选择器：只列满足该槽用途与模态的模型，不兼容的既有指派只读展示。 */
export function ModelSlot(props: {
  slot: NonNullable<CapabilityRow['models']>[number];
  models: readonly ListedModel[];
  value: string | null;
  editable: boolean;
  onChange: (value: string | null) => void;
}) {
  const compatible = props.models.filter(
    (model) => !model.interactiveOnly && isListedModelCompatible(model, props.slot.requirements),
  );
  const assigned = props.models.find((model) => model.id === props.value);
  const incompatible =
    assigned !== undefined &&
    (assigned.interactiveOnly === true ||
      !isListedModelCompatible(assigned, props.slot.requirements));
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
