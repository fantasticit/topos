import { Plus } from '@topos/ui/icons.js';
import { ActionButton } from '@topos/ui/v6.js';
import { BackButton } from '@topos/ui/shared/ui/BackButton.js';
import type { AutomationPort } from '../application/use-automation.js';
import type { AutomationEditorContext } from './AutomationPane.js';
import { AutomationEditorPage } from './AutomationEditorPage.js';
import styles from './automation-v6.module.css';

/** 列表、模板与编辑页之间只切换可见性，未保存草稿由原 owner 保留。 */
export function AutomationEditorRoute({
  port,
  context,
  unavailable,
  hidden,
  onUnavailableClose,
  onClosed,
  onChooseTemplate,
}: {
  port: AutomationPort;
  context: AutomationEditorContext | undefined;
  unavailable: boolean;
  hidden: boolean;
  onUnavailableClose(): void;
  onClosed(savedTaskId?: string): void;
  onChooseTemplate(): void;
}) {
  if (unavailable) {
    return (
      <section className={styles.unavailable}>
        <BackButton onClick={onUnavailableClose}>自动化</BackButton>
        <h1>新建自动化</h1>
        <p role="status">
          {port.capabilityDisabled
            ? '自动化已停用，请在插件设置中启用后重试。'
            : '自动化服务尚未连接。请检查连接后重新打开此页面。'}
        </p>
        {context?.onManageExtensions ? (
          <ActionButton onClick={context.onManageExtensions}>打开插件设置</ActionButton>
        ) : null}
        <ActionButton
          onClick={() => {
            port.onRefresh?.();
            onUnavailableClose();
            onClosed();
          }}
        >
          返回列表
        </ActionButton>
      </section>
    );
  }
  if (port.editing === undefined || context === undefined) {
    return null;
  }
  return (
    <div className={styles.editorPageHost} style={hidden ? { display: 'none' } : undefined}>
      <AutomationEditorPage
        editing={port.editing}
        context={context}
        error={port.actionError ?? ''}
        onChooseTemplate={onChooseTemplate}
        onClosed={onClosed}
      />
    </div>
  );
}

export function NewAutomationButton({ onClick }: { onClick: () => void }) {
  return (
    <ActionButton
      emphasis="primary"
      className={styles.primaryAction!}
      icon={<Plus size={14} strokeWidth={2.5} />}
      data-automation-new
      onClick={onClick}
    >
      新建自动化
    </ActionButton>
  );
}
