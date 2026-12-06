import { useEffect, useRef, useState } from 'react';
import { ActionButton, OwnedPopconfirm, SettingsStack, TextField } from '@topos/ui/v6.js';
import { BackButton } from '@topos/ui/shared/ui/BackButton.js';
import { automationIssuesOf, automationTaskOf } from '../model/automation-draft.js';
import type { AutomationEditing } from '../model/automation-view.js';
import type { AutomationEditorContext } from './AutomationPane.js';
import { AutomationComposer } from './AutomationComposer.js';
import {
  AutomationExecutionFields,
  AutomationExecutionMethod,
} from './AutomationExecutionFields.js';
import { AutomationSettings, AutomationNetworkRead } from './AutomationSettings.js';
import { Tooltip } from 'antd';
import { Info } from '@topos/ui/icons.js';
import { AUTOMATION_LIFECYCLE_SCOPE } from '@topos/plugin-automation';
import styles from './automation-editor-page.module.css';
import { AutomationWebhook, type AutomationWebhookHandle } from './AutomationWebhook.js';

/** 端口与局域网开关随任务一起保存；写失败时整次保存算失败，页面留着让用户重试。 */
async function commitWebhook(handle: AutomationWebhookHandle | null): Promise<boolean> {
  try {
    await handle?.commit();
    return true;
  } catch {
    return false;
  }
}

/** 页头保持可操作；创建失败保留原草稿，返回前明确处理未保存修改。 */
export function AutomationEditorPage({
  editing,
  context,
  error,
  onChooseTemplate,
  onClosed,
}: {
  editing: AutomationEditing;
  context: AutomationEditorContext;
  error: string;
  onChooseTemplate?: (() => void) | undefined;
  onClosed(savedTaskId?: string): void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const baseline = useRef(JSON.stringify(editing.draft));
  const webhook = useRef<AutomationWebhookHandle>(null);
  // 已落盘的就是 Webhook 触发，才有地址与密钥可看；刚切过来还没保存的只提示「保存后生成」。
  const savedWebhook = useRef(editing.existing && editing.draft.triggerKind === 'webhook').current;
  const busy = useRef(false);
  const [submitting, setSubmitting] = useState(false);
  const [failure, setFailure] = useState('');
  const [leaving, setLeaving] = useState<'back' | 'cancel' | 'chat'>();
  const draft = editing.draft;
  const dirty = JSON.stringify(draft) !== baseline.current;
  const issues = automationIssuesOf(draft);
  const missingModel = draft.execution === undefined && context.models.length === 0;
  const patch = (next: Partial<typeof draft>) => editing.onChange({ ...draft, ...next });
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, []);
  const close = (chat = false, savedTaskId?: string) => {
    editing.onClose();
    if (chat) {
      context.onChatCreate?.();
    } else {
      onClosed(savedTaskId);
    }
  };
  const leave = (target: 'back' | 'cancel' | 'chat') => {
    if (busy.current) {
      return;
    }
    if (dirty) {
      setLeaving(target);
    } else {
      close(target === 'chat');
    }
  };
  const submit = async () => {
    const task = automationTaskOf(draft, Date.now());
    if (busy.current || task === null || missingModel) {
      return;
    }
    busy.current = true;
    setSubmitting(true);
    setFailure('');
    try {
      if ((await editing.onSubmit(task)) === null) {
        setFailure('保存失败，输入已保留。请检查后重试。');
        return;
      }
      if (!(await commitWebhook(webhook.current))) {
        setFailure('保存失败，输入已保留。请检查后重试。');
        return;
      }
      close(false, editing.taskId);
    } catch (reason) {
      setFailure(reason instanceof Error ? reason.message : '保存失败，输入已保留。请重试。');
    } finally {
      busy.current = false;
      setSubmitting(false);
    }
  };
  const confirmLeave = (target: 'back' | 'cancel' | 'chat', button: React.ReactElement) => (
    <OwnedPopconfirm
      title="放弃未保存的修改？"
      description="离开后，本次修改将不会保留。"
      open={leaving === target}
      onOpenChange={(open) => {
        if (!open) {
          setLeaving(undefined);
        }
      }}
      onConfirm={() => close(target === 'chat')}
      onCancel={() => setLeaving(undefined)}
      okText="放弃修改"
      cancelText="继续编辑"
    >
      {button}
    </OwnedPopconfirm>
  );
  return (
    <section
      className={styles.page}
      data-automation-editor-screen={editing.existing ? 'edit' : 'new'}
    >
      <header className={styles.header}>
        {confirmLeave(
          'back',
          <BackButton disabled={submitting} onClick={() => leave('back')}>
            自动化
          </BackButton>,
        )}
        <div className={styles.titleRow}>
          <div>
            <h1 ref={heading} tabIndex={-1}>
              {editing.existing ? '编辑自动化' : '新建自动化'}
            </h1>
            <p>定义任务内容，并设置执行计划。</p>
          </div>
          <div className={styles.actions}>
            {confirmLeave(
              'cancel',
              <ActionButton disabled={submitting} onClick={() => leave('cancel')}>
                取消
              </ActionButton>,
            )}
            <ActionButton
              emphasis="primary"
              loading={submitting}
              data-automation-save
              disabled={issues.length > 0 || missingModel}
              disabledReason={missingModel ? '请配置模型，或选择本机脚本。' : issues[0]?.message}
              onClick={() => void submit()}
            >
              {editing.existing ? '保存' : '创建自动化'}
            </ActionButton>
          </div>
        </div>
        {error || failure ? (
          <p role="alert" className={styles.error}>
            {error || failure}
          </p>
        ) : null}
      </header>
      <div className={styles.body}>
        <div className={styles.columns} inert={submitting}>
          <SettingsStack className={styles.main}>
            <TextField
              label="自动化名称"
              placeholder="为自动化命名"
              value={draft.name}
              disabled={submitting}
              onChange={(event) => patch({ name: event.target.value })}
            />
            <div className={styles.prompt}>
              <div className={styles.promptHeading}>
                <span>任务内容</span>
                <AutomationExecutionMethod inline value={draft} patch={patch} />
              </div>
              <AutomationComposer
                value={draft}
                context={context}
                patch={patch}
                disabled={submitting}
              />
              {missingModel ? (
                <div role="status" className={styles.modelNotice}>
                  <span>尚未配置可用模型，请配置模型或选择本机脚本。</span>
                  <ActionButton onClick={context.onConfigureModel}>去配置</ActionButton>
                </div>
              ) : null}
              {draft.prompt.trim() === ''
                ? null
                : issues
                    .filter((one) => one.field === 'prompt')
                    .map((one) => (
                      <p key={one.field} role="alert">
                        {one.message}
                      </p>
                    ))}
            </div>
            {editing.existing ? null : (
              <div className={styles.alternatives}>
                {onChooseTemplate ? (
                  <ActionButton
                    emphasis="tool"
                    data-automation-template-link
                    disabled={submitting}
                    onClick={onChooseTemplate}
                  >
                    从模板选择
                  </ActionButton>
                ) : null}
                {context.onChatCreate
                  ? confirmLeave(
                      'chat',
                      <ActionButton
                        emphasis="tool"
                        disabled={submitting}
                        onClick={() => leave('chat')}
                      >
                        通过对话创建
                      </ActionButton>,
                    )
                  : null}
              </div>
            )}
            <AutomationExecutionFields
              showMethod={false}
              value={draft}
              patch={patch}
              sessions={context.sessions}
            />
            <AutomationNetworkRead value={draft} patch={patch} />
            {issues
              .filter((one) => one.field === 'execution')
              .map((one) => (
                <p key={one.field} role="alert">
                  {one.message}
                </p>
              ))}
          </SettingsStack>
          <div className={styles.settings}>
            <AutomationSettings
              timing="only"
              value={draft}
              issueOf={(field) => issues.find((one) => one.field === field)}
              patch={patch}
              webhook={
                <AutomationWebhook
                  ref={webhook}
                  bridge={context.bridge}
                  taskId={savedWebhook ? editing.taskId : undefined}
                />
              }
            />
            <AutomationSettings
              timing="omit"
              permission="omit"
              value={draft}
              connectors={context.connectors}
              issueOf={(field) => issues.find((one) => one.field === field)}
              patch={patch}
            />
          </div>
        </div>
        <p className={styles.notice}>
          <Info size={15} />
          <span>应用运行期间按计划执行；退出应用后不再执行，错过的任务不会补跑。</span>
          <Tooltip trigger={['hover', 'focus']} title={AUTOMATION_LIFECYCLE_SCOPE}>
            <ActionButton emphasis="tool" aria-label="执行时机说明">
              说明
            </ActionButton>
          </Tooltip>
        </p>
      </div>
    </section>
  );
}
