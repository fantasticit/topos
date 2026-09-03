import { useEffect, useState } from 'react';
import { Alert, Button, Checkbox, Modal } from 'antd';

import type { ListedModel } from './live-state.js';
import {
  ProfileFields,
  profileDraftOf,
  type ProfileDraft,
  validProfileDraft,
} from './model-profile-form.js';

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
  useEffect(() => {
    if (props.open) {
      setDraft(initialDraft(props.model, props.mode));
      setSetAsDefault(false);
    }
  }, [props.mode, props.model, props.open]);
  const requiresDefault = props.mode === 'copy' && props.currentModelId === null;
  const defaultCompatible =
    draft.purpose === 'chat' &&
    draft.inputModalities.includes('text') &&
    draft.outputModalities.includes('text');
  const aliasAvailable = !props.unavailableAliases.includes(draft.displayName.trim());
  const ready =
    validProfileDraft(draft) &&
    aliasAvailable &&
    (!requiresDefault || (setAsDefault && defaultCompatible));
  return (
    <Modal
      open={props.open}
      title={props.mode === 'copy' ? '复制模型配置' : '修改模型配置'}
      width={620}
      onCancel={props.onClose}
      footer={[
        <Button key="cancel" onClick={props.onClose}>
          取消
        </Button>,
        <Button
          key="save"
          type="primary"
          loading={busy}
          disabled={!ready}
          onClick={() => {
            setBusy(true);
            void props
              .onSave(draft, setAsDefault)
              .catch(() => undefined)
              .finally(() => setBusy(false));
          }}
        >
          保存
        </Button>,
      ]}
    >
      {props.mode === 'copy' ? (
        <Alert type="info" showIcon title="复制会创建新的稳定配置；请使用该渠道内未占用的别名。" />
      ) : null}
      {aliasAvailable ? null : <Alert type="error" showIcon title="该渠道内已存在同名配置。" />}
      <ProfileFields value={draft} onChange={setDraft} />
      {requiresDefault ? (
        <Checkbox
          checked={setAsDefault}
          disabled={!defaultCompatible}
          onChange={(event) => setSetAsDefault(event.target.checked)}
        >
          将此配置设为默认对话模型
        </Checkbox>
      ) : null}
    </Modal>
  );
}

function initialDraft(model: ListedModel, mode: ProfileEditorMode): ProfileDraft {
  const draft = profileDraftOf(model);
  return mode === 'copy' ? { ...draft, displayName: `${draft.displayName} 副本` } : draft;
}
