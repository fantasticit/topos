import { AutomationExecutionFields } from './AutomationExecutionFields.js';
import { EditorDialog, TextField, SettingsGroup } from '@topos/ui/v6.js';
import { MentionTextArea } from '@topos/ui/shared/ui/MentionTextArea.js';
import { automationIssuesOf, automationTaskOf } from '../model/automation-draft.js';
import type { AutomationEditing } from '../model/automation-view.js';
import type { AutomationEditorContext } from './AutomationPane.js';
import { AutomationCompose } from './AutomationCompose.js';
import { AutomationSettings } from './AutomationSettings.js';
import { AutomationLifecycleNotice } from './AutomationLifecycleNotice.js';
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
  const patch = (next: Partial<typeof draft>) => editing.onChange({ ...draft, ...next });
  return (
    <EditorDialog
      open
      title={editing.existing ? '编辑自动化' : '新建自动化'}
      onClose={editing.onClose}
      disabled={issues.length !== 0}
      submitLabel={editing.existing ? '保存' : '创建自动化'}
      onSubmit={async () => {
        const task = automationTaskOf(draft, Date.now());
        if (task === null) {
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
        <AutomationLifecycleNotice />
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
        <AutomationExecutionFields value={draft} patch={patch} sessions={context.sessions} />
        {issues.find((one) => one.field === 'execution') === undefined ? null : (
          <p role="alert">{issues.find((one) => one.field === 'execution')?.message}</p>
        )}
        <div className={styles.settings}>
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
