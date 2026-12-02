import { ActionButton } from '@topos/ui/v6.js';
import { Alert, Select, Tag } from 'antd';
import {
  ExternalLink as ArrowSquareOut,
  ShieldCheck,
  ShieldAlert as ShieldWarning,
  Layers as Stack,
} from '@topos/ui/icons.js';
import { useWaitIndicator } from '@topos/ui/shared/ui/use-wait-indicator.js';
import { useState } from 'react';

import type { ApprovalMode } from '@topos/core/protocol';

import type { SecurityOverview } from '@/features/security/model/security-port.js';
import { sandboxModeLabelOf } from '@/shared/lib/sandbox-labels.js';
import {
  APPROVAL_MODE_LABELS,
  MODE_SOURCE_LABELS,
} from '@/features/security/model/security-center-view.js';
import type { SandboxChoice } from '@/shared/lib/slash.js';
import type { SecurityPort } from '@/features/security/model/security-port.js';
import { useSecurityOperation } from '@/features/security/application/use-security-operation.js';
import styles from '@/features/security/ui/security-center.module.css';

export function SecurityOverviewPane(props: {
  readonly overview: SecurityOverview;
  readonly port: SecurityPort;
  readonly sandboxMode: SandboxChoice;
  readonly onRefresh: () => Promise<void>;
  readonly onOpenPlugins?: (() => void) | undefined;
}) {
  const { busy: saving, error, perform } = useSecurityOperation();
  const showSaving = useWaitIndicator(saving);
  const [modeScope, setModeScope] = useState<'user' | 'workspace'>(
    props.port.workspaceId ? 'workspace' : 'user',
  );
  const settings = props.overview.settings;
  const fullAccess = props.sandboxMode === 'danger-full-access';
  const setMode = async (mode: ApprovalMode) => {
    await perform(async () => {
      await props.port.setMode(props.port.workspaceId ? modeScope : 'user', mode);
      await props.onRefresh();
    });
  };
  return (
    <div className={styles.stack} data-security-overview>
      {error ? <Alert type="error" showIcon title={error} /> : null}
      {fullAccess ? (
        <Alert
          type="warning"
          showIcon
          data-full-access-warning
          title="当前文件访问范围为完全访问"
          description="工作区边界不限制文件与进程访问。审批规则和文件访问保护仍然生效，未获批准的敏感操作不会执行。"
        />
      ) : null}
      <section className={styles.hero}>
        <div className={styles.heroIcon}>{fullAccess ? <ShieldWarning /> : <ShieldCheck />}</div>
        <div
          className={styles.heroCopy}
          data-approval-mode
          data-mode={settings.mode}
          data-source={settings.modeSource}
        >
          <span>当前审批模式</span>
          <strong>{APPROVAL_MODE_LABELS[settings.mode]}</strong>
          <small>来源：{MODE_SOURCE_LABELS[settings.modeSource]}</small>
          <small data-current-sandbox>文件访问范围：{sandboxModeLabelOf(props.sandboxMode)}</small>
        </div>
        <label className={styles.modeField}>
          应用范围
          <Select
            aria-label="审批模式设置范围"
            value={props.port.workspaceId ? modeScope : 'user'}
            disabled={saving}
            onChange={setModeScope}
            options={[
              { value: 'workspace', label: '当前工作区设置', disabled: !props.port.workspaceId },
              { value: 'user', label: '用户默认设置' },
            ]}
          />
        </label>
        <label className={styles.modeField}>
          审批模式
          <Select
            aria-label="当前工作区审批模式"
            value={modeScope === 'user' ? props.overview.userSettings.mode : settings.mode}
            loading={showSaving}
            aria-busy={saving}
            disabled={saving}
            onChange={(mode) => void setMode(mode)}
            options={Object.entries(APPROVAL_MODE_LABELS).map(([value, label]) => ({
              value,
              label,
            }))}
          />
        </label>
      </section>
      <div className={styles.metrics}>
        <article data-rule-count="allow">
          <span>生效允许规则</span>
          <strong>{props.overview.counts.allow}</strong>
        </article>
        <article data-rule-count="deny">
          <span>生效拒绝规则</span>
          <strong>{props.overview.counts.deny}</strong>
        </article>
        <article data-rule-count="external">
          <span>外部服务授权</span>
          <strong>{props.overview.counts.external}</strong>
        </article>
      </div>
      <section className={styles.card}>
        <header className={styles.cardHeader}>
          <div>
            <Stack size={18} />
            <strong>插件权限</strong>
          </div>
        </header>
        <p>插件自身的代码权限和它能调用的工具分开管理。允许插件运行不会自动批准工具调用。</p>
        <ActionButton icon={<ArrowSquareOut size={14} />} onClick={props.onOpenPlugins}>
          打开插件配置
        </ActionButton>
      </section>
      <section className={styles.card}>
        <header className={styles.cardHeader}>
          <strong>最近阻止事件</strong>
          {props.overview.recentBlocked.length > 0 ? (
            <Tag>{props.overview.recentBlocked.length}</Tag>
          ) : null}
        </header>
        {props.overview.recentBlocked.length === 0 ? (
          <p>最近没有被审批策略阻止的操作。</p>
        ) : (
          <div className={styles.compactList}>
            {props.overview.recentBlocked.map((event) => (
              <div key={event.id}>
                <strong>{event.actionSummary}</strong>
                <span>{event.targetSummary ?? '目标未提供'}</span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
