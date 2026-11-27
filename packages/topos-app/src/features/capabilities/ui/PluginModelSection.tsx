import { useWindowDraft } from '@/platform/desktop/use-window-draft.js';
import { WaitButton } from '@topos/ui/shared/ui/WaitButton.js';
import { Alert } from 'antd';
import { useState } from 'react';

import { isListedModelCompatible } from '@/features/models/model/index.js';
import { type CapabilityRow } from '@/platform/host/contracts/capability-listings.js';
import { type ListedModel } from '@/platform/host/contracts/model-listings.js';
import { ModelSlot } from './ModelSlot.js';
import styles from './plugin-model-section.module.css';

type ModelSelection = Readonly<Record<string, string | null>>;
type Slots = NonNullable<CapabilityRow['models']>;

/**
 * 插件配置二级页里平台那一节「模型」：该插件声明的每个模型槽一个选择器，保存时逐槽报出
 * 「哪个插件、哪一格、指到哪」。没给写入口（`onSetModel`）就只读：选择器禁用、不出保存。
 */
export function PluginModelSection(props: {
  readonly pluginId: string;
  readonly slots: Slots;
  readonly models: readonly ListedModel[];
  readonly onSetModel?:
    | ((pluginId: string, key: string, profileId: string | null) => boolean | Promise<boolean>)
    | undefined;
}) {
  const { slots } = props;
  const [draft, setDraft] = useState<ModelSelection>(() =>
    Object.fromEntries(slots.map((slot) => [slot.key, slot.profileId])),
  );
  const [saving, setSaving] = useState(false);
  const editable = props.onSetModel !== undefined;
  const dirty = slots.some((slot) => (draft[slot.key] ?? null) !== slot.profileId);
  useWindowDraft(dirty, saving ? 1 : 0);
  const invalid = slots.some((slot) => {
    const selected = draft[slot.key] ?? null;
    return (
      selected !== null &&
      !props.models.some(
        (model) =>
          model.id === selected &&
          !model.interactiveOnly &&
          isListedModelCompatible(model, slot.requirements),
      )
    );
  });
  const save = async (): Promise<void> => {
    if (props.onSetModel === undefined) {
      return;
    }
    setSaving(true);
    try {
      for (const slot of slots) {
        const selected = draft[slot.key] ?? null;
        if (
          selected !== slot.profileId &&
          !(await props.onSetModel(props.pluginId, slot.key, selected))
        ) {
          return;
        }
      }
    } finally {
      setSaving(false);
    }
  };
  return (
    <section className={styles.section} data-plugin-config-model-section="true">
      <h2 className={styles.heading}>模型</h2>
      <p className={styles.hint}>
        {editable ? '该插件使用的模型在此指定；未指定时相关功能不可用。' : '当前无法修改模型配置。'}
      </p>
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
      {editable ? (
        <div className={styles.actions}>
          <WaitButton
            type="primary"
            data-plugin-config-model-save="true"
            waiting={saving}
            disabled={!dirty || invalid}
            onClick={() => void save()}
          >
            保存
          </WaitButton>
        </div>
      ) : null}
    </section>
  );
}
