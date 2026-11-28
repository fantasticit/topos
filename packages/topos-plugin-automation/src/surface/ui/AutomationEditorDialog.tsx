import { AutomationExecutionFields } from './AutomationExecutionFields.js';
import { ActionButton, EditorDialog, TextField, SettingsGroup } from '@topos/ui/v6.js';
import { MentionTextArea } from '@topos/ui/shared/ui/MentionTextArea.js';
import { automationIssuesOf, automationTaskOf } from '../model/automation-draft.js';
import type { AutomationEditing } from '../model/automation-view.js';
import type { AutomationEditorContext } from './AutomationPane.js';
import { AutomationCompose } from './AutomationCompose.js';
import { AutomationSettings } from './AutomationSettings.js';
import { Dropdown, Tooltip } from 'antd';
import { AUTOMATION_TEMPLATES } from '../model/automation-templates.js';
import { AUTOMATION_LIFECYCLE_SCOPE } from '@topos/plugin-automation';
import styles from './automation-v6.module.css';

/** 公共对话框负责提交互斥与失败保留；任务字段仍使用既有校验和真实选择器。 */
export function AutomationEditorDialog({
  editing,
  context,
  error,
}: {
  editing: AutomationEditing;
  context: AutomationEditorContext;
  error: string;
}) {
  const draft = editing.draft;
  const issues = automationIssuesOf(draft);
  const missingModel = draft.execution === undefined && context.models.length === 0;
  const patch = (next: Partial<typeof draft>) => editing.onChange({ ...draft, ...next });
  return (
    <EditorDialog
      open
      width={720}
      title={editing.existing ? '编辑自动化' : '新建自动化'}
      onClose={editing.onClose}
      disabled={issues.length !== 0 || missingModel}
      submitLabel={editing.existing ? '保存' : '创建自动化'}
      onSubmit={async () => {
        const task = automationTaskOf(draft, Date.now());
        if (task === null || missingModel) {
          throw new Error('任务配置无效');
        }
        if ((await editing.onSubmit(task)) === null) {
          throw new Error('保存失败');
        }
      }}
    >
      <div
        className={styles.editor}
        data-automation-editor-screen={editing.existing ? 'edit' : 'new'}
      >
        <div className={styles.editorMain}>
          {editing.existing ? null : (
            <div className={styles.editorActions}>
              <Dropdown
                trigger={['click']}
                menu={{
                  items: AUTOMATION_TEMPLATES.map((one) => ({ key: one.id, label: one.name })),
                  onClick: ({ key }) => {
                    const template = AUTOMATION_TEMPLATES.find((one) => one.id === key);
                    if (template) {
                      patch(template.draft);
                    }
                  },
                }}
              >
                <ActionButton>选择任务模板</ActionButton>
              </Dropdown>
              {context.onChatCreate ? (
                <ActionButton
                  onClick={() => {
                    editing.onClose();
                    context.onChatCreate?.();
                  }}
                >
                  通过对话创建
                </ActionButton>
              ) : null}
            </div>
          )}
          <p className={styles.editorHint}>
            退出应用后不再执行，错过的任务不会补跑。
            <Tooltip trigger={['hover', 'focus']} title={AUTOMATION_LIFECYCLE_SCOPE}>
              <button type="button" className={styles.help}>
                执行说明
              </button>
            </Tooltip>
          </p>
          {missingModel ? (
            <div role="status">
              <p>尚未配置可用模型。请先添加模型供应商，或选择本机脚本任务。</p>
              <ActionButton onClick={context.onConfigureModel}>配置模型</ActionButton>
            </div>
          ) : null}
          {error === '' ? null : <p role="alert">{error}</p>}
          <TextField
            label="任务标题"
            value={draft.name}
            onChange={(event) => patch({ name: event.target.value })}
          />
          <MentionTextArea
            label="任务内容"
            text={draft.prompt}
            onChange={(prompt) => patch({ prompt })}
          />
          <SettingsGroup title="工作区与模型">
            <div className={styles.selectors}>
              <AutomationCompose
                selectorsOnly
                value={draft}
                workspaces={context.workspaces}
                models={context.models}
                skills={context.skills}
                summons={context.summons}
                issueOf={(field) => issues.find((one) => one.field === field)}
                onConfigureModel={context.onConfigureModel}
                onManageSkills={context.onManageSkills}
                patch={patch}
              />
            </div>
          </SettingsGroup>
        </div>
        <div className={styles.settings}>
          <AutomationExecutionFields value={draft} patch={patch} sessions={context.sessions} />
          {issues.find((one) => one.field === 'execution') === undefined ? null : (
            <p role="alert">{issues.find((one) => one.field === 'execution')?.message}</p>
          )}
          <AutomationSettings
            value={draft}
            connectors={context.connectors}
            issueOf={(field) => issues.find((one) => one.field === field)}
            patch={patch}
          />
        </div>
      </div>
    </EditorDialog>
  );
}
