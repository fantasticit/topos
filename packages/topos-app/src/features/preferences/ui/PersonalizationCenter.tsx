import { useEffect, useState, type ReactNode } from 'react';
import { Form, Input } from 'antd';
import { ActionButton, SelectField, SettingsGroup, SettingsRow } from '@topos/ui/v6.js';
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
  onWorkspace: () => void;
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
    <div className={`${styles.page} ${styles.personalization}`}>
      <PreferenceState
        loading={resource.loading && saved === null}
        error={resource.error}
        retry={resource.refresh}
      />
      {saved === null ? null : (
        <>
          <SettingsGroup title="个人偏好" id="defaults" framed={false}>
            <Form
              className={styles.instructionForm}
              layout="vertical"
              onFinish={() => {
                void save({ defaultInstructions: draft }, revision)
                  .then(() => setEditing(false))
                  .catch(() => undefined);
              }}
            >
              <Form.Item label="默认工作指令">
                <p className={styles.instructionHint}>
                  为新任务设置工作偏好；任务中的明确要求优先。
                </p>
                <Input.TextArea
                  aria-label="默认工作指令"
                  value={editing ? draft : saved.defaultInstructions}
                  rows={7}
                  placeholder={
                    '例如：\n请用简体中文回答。\n先说明结论，再列出关键依据。\n修改文件前先说明影响范围。'
                  }
                  style={{ resize: 'none' }}
                  maxLength={8000}
                  disabled={resource.saving}
                  onChange={(event) => {
                    if (!editing) {
                      setRevision(saved.revision);
                    }
                    setDraft(event.target.value);
                    setEditing(true);
                  }}
                />
              </Form.Item>
              <div className={styles.formFooter}>
                <span className={styles.muted}>
                  {(editing ? draft : saved.defaultInstructions).length.toLocaleString('zh-CN')} /
                  8,000
                </span>
                <ActionButton
                  htmlType="submit"
                  loading={resource.saving}
                  disabled={!editing || draft === saved.defaultInstructions}
                >
                  保存
                </ActionButton>
              </div>
            </Form>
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
            <SettingsRow title="工作区约定" description="在工作区中查看文件位置和当前约定。">
              <ActionButton emphasis="tool" onClick={props.onWorkspace}>
                在工作区中查看
              </ActionButton>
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
    </div>
  );
}
