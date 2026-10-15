import { Alert, Button, Checkbox } from 'antd';
import { useEffect, useState } from 'react';
import { AppModal } from '../../../shared/ui/AppOverlay.js';

import { type ListedModel } from '@/platform/host/contracts/model-listings.js';
import {
  ProfileFields,
  profileDraftOf,
  validProfileDraft,
  type ProfileDraft,
} from './model-profile-form.js';
import styles from './model-profile-form.module.css';
import type { ModelPurposeOption } from '../model/model-purpose-options.js';

export type ProfileEditorMode = 'edit' | 'copy';

/**
 * 这次编辑对着什么。
 *
 * **从零新建不走这里**：那条路在「选择并配置模型」那个弹窗里（目录勾选或手动输入
 * 标识，`model-catalog-picker.tsx`），它本来就在渠道行那颗「添加模型」后面。
 */
export type ProfileEditorTarget = { readonly mode: ProfileEditorMode; readonly model: ListedModel };

export function ModelProfileEditor(props: {
  open: boolean;
  target: ProfileEditorTarget;
  currentModelId: string | null;
  unavailableAliases: readonly string[];
  purposeOptions?: readonly ModelPurposeOption[] | undefined;
  onClose: () => void;
  onSave: (draft: ProfileDraft, setAsDefault: boolean) => Promise<void>;
}) {
  const { target } = props;
  const [draft, setDraft] = useState(() => initialDraft(target));
  const [setAsDefault, setSetAsDefault] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState('');
  useEffect(() => {
    if (props.open) {
      setDraft(initialDraft(target));
      setSetAsDefault(false);
      setSaveError('');
    }
  }, [target, props.open]);
  const defaultCompatible =
    draft.purpose === 'chat' &&
    draft.inputModalities.includes('text') &&
    draft.outputModalities.includes('text');
  const missingDefault = target.mode === 'copy' && props.currentModelId === null;
  const requiresDefault = missingDefault && defaultCompatible;
  const blockedByDefault = missingDefault && !defaultCompatible;
  const aliasAvailable = !props.unavailableAliases.includes(draft.displayName.trim());
  const ready =
    validProfileDraft(draft) &&
    aliasAvailable &&
    !blockedByDefault &&
    (!requiresDefault || (setAsDefault && defaultCompatible));
  return (
    <AppModal
      open={props.open}
      title={EDITOR_TITLES[target.mode]}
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
        {target.mode === 'copy' ? (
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
        <ProfileFields
          value={draft}
          onChange={setDraft}
          {...(props.purposeOptions === undefined ? {} : { purposeOptions: props.purposeOptions })}
        />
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
    </AppModal>
  );
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 两种处境各是一句话，措辞要让用户知道保存之后会发生什么。 */
const EDITOR_TITLES: Readonly<Record<ProfileEditorMode, string>> = {
  copy: '复制模型配置',
  edit: '修改模型配置',
};

function initialDraft(target: ProfileEditorTarget): ProfileDraft {
  const draft = profileDraftOf(target.model);
  return target.mode === 'copy' ? { ...draft, displayName: `${draft.displayName} 副本` } : draft;
}
