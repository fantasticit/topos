import { Button } from '@topos/ui/controls.js';
import { CaretRight } from '@phosphor-icons/react';
import { ProviderIcon } from '../shared/ProviderIcon.js';
import { mentionPlainText } from '@topos/ui/shared/lib/mention.js';
import { EXTERNAL_PROVIDER_ICONS } from '../shared/provider-brand-icons.js';
import {
  EXECUTION_PHASES,
  executionPhase,
  modelLabel,
  type MonitorItem,
} from '../model/monitor.js';
import { TASK_STATUS_LABELS } from '../model/types.js';
import { ContextReading } from './ContextReading.js';
import styles from './monitor.module.css';

export function MonitorCard({
  row,
  online,
  onInspect,
  onOpen,
}: {
  row: MonitorItem;
  online: boolean;
  onInspect?: (() => void) | undefined;
  onOpen: () => void;
}) {
  const phase =
    EXECUTION_PHASES[executionPhase(row.status, row.observation, row.instructionId)] ??
    TASK_STATUS_LABELS[row.status] ??
    '状态未提供';
  const title = mentionPlainText(row.title || row.ownerTitle || '未命名任务');
  return (
    <article className={styles.runCard} data-external-task={row.id}>
      <header className={styles.runHead}>
        <span className={styles.runLogo} data-provider={row.profile.provider}>
          <ProviderIcon
            provider={row.profile.provider}
            icon={
              EXTERNAL_PROVIDER_ICONS[row.profile.provider as keyof typeof EXTERNAL_PROVIDER_ICONS]
            }
            size={24}
          />
        </span>
        <strong>{row.profile.name}</strong>
        <span className={styles.runStatus} data-state={row.status}>
          {phase}
        </span>
      </header>
      <div className={styles.runBody}>
        <Button type="text" className={styles.taskLink ?? ''} onClick={onOpen} title={title}>
          {title}
        </Button>
        <span className={styles.runModel} title={modelLabel(row.observation, row.profile.model)}>
          {row.observation?.reportedModel ?? row.profile.model ?? '模型未提供'}
        </span>
        <ContextReading observation={row.observation} compact />
        {row.usage ? (
          <span className={styles.muted}>
            累计 ↑ {row.usage.inputTokens.toLocaleString()} · ↓{' '}
            {row.usage.outputTokens.toLocaleString()}
            {row.usage.complete ? '' : '（部分记录）'}
          </span>
        ) : null}
        {row.queued > 0 ? <span className={styles.muted}>等待执行 {row.queued} 条指令</span> : null}
        {row.needsAttention ? <span className={styles.attention}>需要核对执行结果</span> : null}
      </div>
      <footer className={styles.runFooter} data-run-card-footer>
        <span className={styles.muted} title={new Date(row.updatedAt).toLocaleString()}>
          更新于 {new Date(row.updatedAt).toLocaleTimeString()}
          {row.isolated ? ' · 独立目录' : ''}
        </span>
        {onInspect ? (
          <Button
            className={styles.cardAction ?? ''}
            icon={<CaretRight size={14} />}
            title="查看详情"
            disabled={!online}
            onClick={onInspect}
            aria-label={`查看 ${row.profile.name} 执行详情`}
          />
        ) : null}
      </footer>
    </article>
  );
}
