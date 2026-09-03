import { useEffect, useState } from 'react';
import { Alert, Button, Checkbox, Modal } from 'antd';

import type { ListedModel } from './live-state.js';
import {
  ProfileFields,
  profileDraftOf,
  type ProfileDraft,
  validProfileDraft,
} from './model-profile-form.js';
import styles from './model-profile-form.module.css';

export type ProfileEditorMode = 'edit' | 'copy';

export function ModelProfileEditor(props: {
  open: boolean;
  model: ListedModel;
  mode: ProfileEditorMode;
  currentModelId: string | null;
  unavailableAliases: readonly string[];
  onClose: () => void;
  onSave: (draft: ProfileDraft, setAsDefault: boolean) => Promise<void>;
}) {
  const [draft, setDraft] = useState(() => initialDraft(props.model, props.mode));
  const [setAsDefault, setSetAsDefault] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState('');
  useEffect(() => {
    if (props.open) {
      setDraft(initialDraft(props.model, props.mode));
      setSetAsDefault(false);
      setSaveError('');
    }
  }, [props.mode, props.model, props.open]);
  const defaultCompatible =
    draft.purpose === 'chat' &&
    draft.inputModalities.includes('text') &&
    draft.outputModalities.includes('text');
  const missingDefault = props.mode === 'copy' && props.currentModelId === null;
  const requiresDefault = missingDefault && defaultCompatible;
  const blockedByDefault = missingDefault && !defaultCompatible;
  const aliasAvailable = !props.unavailableAliases.includes(draft.displayName.trim());
  const ready =
    validProfileDraft(draft) &&
    aliasAvailable &&
    !blockedByDefault &&
    (!requiresDefault || (setAsDefault && defaultCompatible));
  return (
    <Modal
      open={props.open}
      title={props.mode === 'copy' ? '复制模型配置' : '修改模型配置'}
      width={880}
      centered
      classNames={{ body: styles.profileEditorBody ?? '' }}
      onCancel={props.onClose}
      footer={[
        <Button key="cancel" onClick={props.onClose}>
          取消
        </Button>,
        <Button
          key="save"
          type="primary"
          data-model-save="true"
          loading={busy}
          disabled={busy || !ready}
          onClick={() => {
            setBusy(true);
            setSaveError('');
            void props
              .onSave(draft, setAsDefault)
              .catch((error: unknown) => setSaveError(messageOf(error)))
              .finally(() => setBusy(false));
          }}
        >
          保存
        </Button>,
      ]}
    >
      <div data-model-editor="true">
        {props.mode === 'copy' ? (
          <Alert
            type="info"
            showIcon
            title="复制会创建新的独立配置，请填写该渠道内未使用的配置名称。"
          />
        ) : null}
        {aliasAvailable ? null : <Alert type="error" showIcon title="该渠道内已存在同名配置。" />}
        {saveError === '' ? null : (
          <Alert
            type="error"
            showIcon
            title="无法保存模型配置"
            description={saveError}
            data-model-save-error="true"
          />
        )}
        {blockedByDefault ? (
          <Alert
            type="warning"
            showIcon
            title="请先配置默认对话模型"
            description="当前没有默认对话模型，且此配置不能用于文本对话。请先添加兼容的对话模型，或将本配置调整为可接收并生成文本的对话模型。"
            data-model-default-required="true"
          />
        ) : null}
        <ProfileFields value={draft} onChange={setDraft} />
        {requiresDefault ? (
          <Checkbox
            data-model-default-copy-choice="true"
            checked={setAsDefault}
            onChange={(event) => setSetAsDefault(event.target.checked)}
          >
            将此配置设为默认对话模型
          </Checkbox>
        ) : null}
      </div>
    </Modal>
  );
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function initialDraft(model: ListedModel, mode: ProfileEditorMode): ProfileDraft {
  const draft = profileDraftOf(model);
  return mode === 'copy' ? { ...draft, displayName: `${draft.displayName} 副本` } : draft;
}
