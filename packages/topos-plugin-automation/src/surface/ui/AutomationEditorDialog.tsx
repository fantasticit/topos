import {
  AutomationExecutionFields,
  AutomationExecutionMethod,
} from './AutomationExecutionFields.js';
import {
  ActionButton,
  EditorDialog,
  TextField,
  SettingsGroup,
  SettingsStack,
} from '@topos/ui/v6.js';
import { MentionTextArea } from '@topos/ui/shared/ui/MentionTextArea.js';
import { automationIssuesOf, automationTaskOf } from '../model/automation-draft.js';
import type { AutomationEditing } from '../model/automation-view.js';
import type { AutomationEditorContext } from './AutomationPane.js';
import { AutomationCompose } from './AutomationCompose.js';
import { AutomationSettings } from './AutomationSettings.js';
import { Tooltip } from 'antd';
import { AUTOMATION_LIFECYCLE_SCOPE } from '@topos/plugin-automation';
import styles from './automation-v6.module.css';

/** 公共对话框负责提交互斥与失败保留；任务字段仍使用既有校验和真实选择器。 */
export function AutomationEditorDialog({
  editing,
  context,
  error,
  onChooseTemplate,
}: {
  editing: AutomationEditing;
  context: AutomationEditorContext;
  error: string;
  onChooseTemplate?: (() => void) | undefined;
}) {
  const draft = editing.draft;
  const issues = automationIssuesOf(draft);
  const missingModel = draft.execution === undefined && context.models.length === 0;
  const patch = (next: Partial<typeof draft>) => editing.onChange({ ...draft, ...next });
  return (
    <EditorDialog
      open
      width={800}
      sectionNavigation
      rootClassName={styles.editorDialog!}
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
        <SettingsStack className={styles.editorMain}>
          {error === '' ? null : <p role="alert">{error}</p>}
          <TextField
            label="任务标题"
            placeholder="为自动化命名"
            value={draft.name}
            onChange={(event) => patch({ name: event.target.value })}
          />
          <div className={styles.promptField}>
            <span>任务内容</span>
            <MentionTextArea
              label="任务内容"
              placeholder="例如：汇总工作区中本周新增的资料，列出要点和来源。"
              text={draft.prompt}
              onChange={(prompt) => patch({ prompt })}
            />
          </div>
          <AutomationExecutionMethod value={draft} patch={patch} />
          <SettingsGroup title={draft.execution === undefined ? '工作区与模型' : '工作区'}>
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
            {missingModel ? (
              <div role="status" className={styles.modelNotice}>
                <p>尚未配置可用模型。请添加模型供应商，或将执行方式切换为本机脚本。</p>
                <ActionButton onClick={context.onConfigureModel}>去配置</ActionButton>
              </div>
            ) : null}
          </SettingsGroup>

          <AutomationExecutionFields
            showMethod={false}
            value={draft}
            patch={patch}
            sessions={context.sessions}
          />
          {issues.find((one) => one.field === 'execution') === undefined ? null : (
            <p role="alert">{issues.find((one) => one.field === 'execution')?.message}</p>
          )}
          <p className={styles.editorHint}>
            退出应用后不再执行，错过的任务不会补跑。
            <Tooltip trigger={['hover', 'focus']} title={AUTOMATION_LIFECYCLE_SCOPE}>
              <button type="button" className={styles.help}>
                执行说明
              </button>
            </Tooltip>
          </p>
          {editing.existing ? null : (
            <div className={styles.editorActions}>
              {onChooseTemplate ? (
                <button
                  type="button"
                  className={styles.help}
                  data-automation-template-link
                  onClick={onChooseTemplate}
                >
                  从模板选择
                </button>
              ) : null}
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
        </SettingsStack>
        <div className={styles.settings}>
          <AutomationSettings
            timing="only"
            value={draft}
            issueOf={(field) => issues.find((one) => one.field === field)}
            patch={patch}
          />

          <AutomationSettings
            timing="omit"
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
