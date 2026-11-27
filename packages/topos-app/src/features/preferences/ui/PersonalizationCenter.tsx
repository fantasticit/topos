import { useEffect, useState, type ReactNode } from 'react';
import {
  ActionButton,
  EditorDialog,
  SelectField,
  SettingsGroup,
  SettingsRow,
  TextAreaField,
} from '@topos/ui/v6.js';
import {
  usePreferenceResource,
  type PreferenceCall,
} from '../application/use-preference-resource.js';
import { PreferenceState } from './PreferenceState.js';
import styles from './preferences-v6.module.css';

interface TaskDefaults {
  readonly version: 1;
  readonly revision: number;
  readonly defaultInstructions: string;
  readonly answerLanguage: 'input' | 'zh-CN' | 'en';
}
export function PersonalizationCenter(props: {
  call: PreferenceCall;
  visible: boolean;
  setDirty: (dirty: boolean) => void;
  identity?: (onDirty: (dirty: boolean) => void) => ReactNode;
  onManage: () => void;
}) {
  const resource = usePreferenceResource<TaskDefaults>(
    props.call,
    'desktop.task-preferences.read',
    {},
    props.visible,
  );
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [revision, setRevision] = useState(0);
  const saved = resource.value;
  const [identityDirty, setIdentityDirty] = useState(false);
  const dirty = identityDirty || (editing && draft !== (saved?.defaultInstructions ?? ''));
  const { setDirty } = props;
  useEffect(() => {
    setDirty(dirty);
  }, [dirty, setDirty]);
  const save = (patch: Partial<TaskDefaults>, expectedRevision = saved?.revision ?? 0) =>
    resource.execute(() =>
      props.call('desktop.task-preferences.save', { expectedRevision, patch }),
    );
  return (
    <div className={styles.page}>
      <PreferenceState
        loading={resource.loading && saved === null}
        error={resource.error}
        retry={resource.refresh}
      />
      {saved === null ? null : (
        <>
          <SettingsGroup title="个人偏好" id="defaults">
            <SettingsRow
              title="默认工作指令"
              description={
                saved.defaultInstructions ||
                '为此后新建的任务设置通用偏好。已有任务保持原来的设置。'
              }
            >
              <ActionButton
                aria-label="编辑默认工作指令"
                onClick={() => {
                  setDraft(saved.defaultInstructions);
                  setRevision(saved.revision);
                  setEditing(true);
                }}
              >
                编辑
              </ActionButton>
            </SettingsRow>
            <SettingsRow
              title="回答语言"
              description="任务中的明确要求优先。保存后仅影响此后首次提交的新任务。"
            >
              <SelectField
                label="回答语言"
                disabled={resource.saving}
                value={saved.answerLanguage}
                onChange={(event) =>
                  void save({
                    answerLanguage: event.target.value as TaskDefaults['answerLanguage'],
                  }).catch(() => undefined)
                }
              >
                <option value="input">跟随输入</option>
                <option value="zh-CN">简体中文</option>
                <option value="en">英语</option>
              </SelectField>
            </SettingsRow>
          </SettingsGroup>
          <SettingsGroup title="任务上下文" id="context">
            <SettingsRow
              title="工作区约定"
              description="任务继续使用当前工作区提供的约定；当前未提供单独关闭此项的能力。"
            >
              <span className={styles.muted}>由工作区提供</span>
            </SettingsRow>
            <SettingsRow
              title="已保存偏好"
              description="在对应能力的设置中查看、修改或移除已有偏好。"
            >
              <ActionButton onClick={props.onManage}>管理</ActionButton>
            </SettingsRow>
          </SettingsGroup>
          {props.identity?.(setIdentityDirty)}
        </>
      )}
      <EditorDialog
        open={editing}
        title="默认工作指令"
        disabled={draft.length > 8000 || draft === saved?.defaultInstructions}
        onClose={() => {
          setEditing(false);
          props.setDirty(identityDirty);
        }}
        onSubmit={() => save({ defaultInstructions: draft }, revision)}
      >
        <p>用于新任务的默认偏好。任务明确要求与安全约束优先。</p>
        <TextAreaField
          label="工作指令"
          value={draft}
          rows={12}
          maxLength={8001}
          onChange={(event) => setDraft(event.target.value)}
          {...(draft.length > 8000 ? { error: '工作指令最多可填写 8000 个字符。' } : {})}
        />
        <p className={styles.muted}>{draft.length} / 8000</p>
      </EditorDialog>
    </div>
  );
}
