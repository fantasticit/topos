import { Alert, Popconfirm, Select, Tag } from 'antd';
import { Button, Switch } from '@topos/ui/controls.js';
import { Copy, Globe as GlobeHemisphereWest, Trash2 as Trash } from '@topos/ui/icons.js';
import { useMemo, useState } from 'react';

import type { ApprovalRule } from '@topos/core/protocol';

import {
  approvalResourceLabel,
  approvalTargetLabel,
  copiedRule,
} from '@/features/security/model/security-center-view.js';
import type { SecurityPort } from '@/features/security/model/security-port.js';
import { useSecurityOperation } from '@/features/security/application/use-security-operation.js';
import styles from '@/features/security/ui/security-center.module.css';

type Filter = 'all' | string;

function moment(value?: string): string {
  return value === undefined ? '尚未命中' : new Date(value).toLocaleString();
}

function scopeLabel(rule: ApprovalRule): string {
  if (rule.scope === 'user') {
    return '用户级';
  }
  if (rule.scope === 'workspace') {
    return '当前工作区';
  }
  return '本次任务';
}

export function SecurityRulesPane(props: {
  readonly rules: readonly ApprovalRule[];
  readonly port: SecurityPort;
  readonly onRefresh: () => Promise<void>;
}) {
  const [effect, setEffect] = useState<Filter>('all');
  const [scope, setScope] = useState<Filter>('all');
  const [resource, setResource] = useState<Filter>('all');
  const [enabled, setEnabled] = useState<Filter>('all');
  const { error, busy, perform } = useSecurityOperation();
  const rules = useMemo(
    () =>
      props.rules.filter(
        (rule) =>
          (effect === 'all' || rule.effect === effect) &&
          (scope === 'all' || rule.scope === scope) &&
          (resource === 'all' || rule.matcher.kind === resource) &&
          (enabled === 'all' || String(rule.enabled) === enabled),
      ),
    [enabled, effect, props.rules, resource, scope],
  );
  const toggle = (rule: ApprovalRule, next: boolean) => {
    const run = (confirmed = false) =>
      perform(async () => {
        await props.port.setRuleEnabled(rule, next, confirmed);
        await props.onRefresh();
      });
    if (rule.effect === 'deny' && !next) {
      confirmOverlay({
        title: '停用拒绝规则？',
        content: `变更前：阻止 ${approvalTargetLabel(rule.matcher)}。变更后：不再由此规则阻止。`,
        okText: '确认停用',
        onOk: () => run(true),
      });
      return;
    }
    void run();
  };
  const duplicate = (rule: ApprovalRule, target: 'user' | 'workspace') => {
    if (target === 'workspace' && !props.port.workspaceId) {
      return;
    }
    const run = (confirmed = false) =>
      perform(async () => {
        await props.port.saveRule(copiedRule(rule, target), confirmed);
        await props.onRefresh();
      });
    if (target === 'user' && rule.effect === 'allow') {
      confirmOverlay({
        title: '提升为用户级允许规则？',
        content: `变更前：仅当前工作区。变更后：所有工作区均可批准 ${approvalTargetLabel(rule.matcher)}。`,
        okText: '确认提升',
        onOk: () => run(true),
      });
      return;
    }
    void run();
  };
  return (
    <div className={styles.stack} data-security-rules>
      {error ? <Alert type="error" showIcon title={error} /> : null}
      {!props.port.workspaceId ? <p role="status">请先选择工作区，再复制工作区规则。</p> : null}
      <div className={styles.filters}>
        <Select
          aria-label="允许或拒绝"
          value={effect}
          onChange={setEffect}
          options={[
            { value: 'all', label: '全部结论' },
            { value: 'allow', label: '允许' },
            { value: 'deny', label: '拒绝' },
          ]}
        />
        <Select
          aria-label="规则范围"
          value={scope}
          onChange={setScope}
          options={[
            { value: 'all', label: '全部范围' },
            { value: 'user', label: '用户级' },
            { value: 'workspace', label: '工作区' },
            { value: 'session', label: '本次任务' },
          ]}
        />
        <Select
          aria-label="资源类别"
          value={resource}
          onChange={setResource}
          options={[
            { value: 'all', label: '全部资源' },
            ...[
              'path',
              'command',
              'command-pattern',
              'network',
              'external-tool',
              'bulk-delete',
              'quota',
              'exact-call',
            ].map((value) => ({
              value,
              label: approvalResourceLabel(value as ApprovalRule['matcher']['kind']),
            })),
          ]}
        />
        <Select
          aria-label="启用状态"
          value={enabled}
          onChange={setEnabled}
          options={[
            { value: 'all', label: '全部状态' },
            { value: 'true', label: '已启用' },
            { value: 'false', label: '已停用' },
          ]}
        />
      </div>
      {rules.length === 0 ? (
        <div className={styles.empty}>没有符合筛选条件的审批规则。</div>
      ) : (
        rules.map((rule) => (
          <article className={styles.card} key={rule.id} data-approval-rule={rule.id}>
            <header className={styles.cardHeader}>
              <div className={styles.tags}>
                <Tag>{rule.effect === 'allow' ? '允许' : '拒绝'}</Tag>
                <Tag>{scopeLabel(rule)}</Tag>
                <Tag>{approvalResourceLabel(rule.matcher.kind)}</Tag>
              </div>
              <Switch
                aria-label="启用规则"
                checked={rule.enabled}
                disabled={busy}
                data-rule-enabled={rule.id}
                onChange={(next) => toggle(rule, next)}
              />
            </header>
            <strong className={styles.target}>{approvalTargetLabel(rule.matcher)}</strong>
            <dl className={styles.ruleMeta}>
              <div>
                <dt>创建时间</dt>
                <dd>{moment(rule.createdAt)}</dd>
              </div>
              <div>
                <dt>最后命中</dt>
                <dd>{moment(rule.lastMatchedAt)}</dd>
              </div>
              <div>
                <dt>命中次数</dt>
                <dd>{rule.matchCount ?? 0}</dd>
              </div>
              <div>
                <dt>后台任务</dt>
                <dd>{rule.enabled ? '生效' : '启用后生效'}</dd>
              </div>
            </dl>
            <footer className={styles.actions}>
              {rule.scope === 'user' ? (
                <Button
                  size="small"
                  icon={<Copy size={14} />}
                  disabled={busy || !props.port.workspaceId}
                  data-copy-workspace-rule={rule.id}
                  onClick={() => duplicate(rule, 'workspace')}
                >
                  复制为工作区规则
                </Button>
              ) : null}
              {rule.scope === 'workspace' ? (
                <Button
                  size="small"
                  icon={<GlobeHemisphereWest size={14} />}
                  data-promote-rule={rule.id}
                  disabled={busy}
                  onClick={() => duplicate(rule, 'user')}
                >
                  提升为用户级规则
                </Button>
              ) : null}
              {rule.scope === 'session' ? null : (
                <Popconfirm
                  title="撤销这条审批规则？"
                  description="撤销后无法恢复，但不会影响既有审计记录。"
                  onConfirm={() =>
                    perform(async () => {
                      await props.port.removeRule(rule, true);
                      await props.onRefresh();
                    })
                  }
                >
                  <Button
                    danger
                    size="small"
                    icon={<Trash size={14} />}
                    data-rule-remove={rule.id}
                    disabled={busy}
                  >
                    撤销
                  </Button>
                </Popconfirm>
              )}
            </footer>
          </article>
        ))
      )}
    </div>
  );
}

import { confirmOverlay } from '@/shared/ui/AppOverlay.js';
