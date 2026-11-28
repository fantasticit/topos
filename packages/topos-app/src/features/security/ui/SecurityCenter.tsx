import { WaitSkeleton } from '@topos/ui/shared/ui/WaitSkeleton.js';
import { Alert } from 'antd';
import { ActionButton as Button, ChoiceStrip } from '@topos/ui/v6.js';
import { FileText, ListChecks, ShieldCheck, SlidersVertical as Sliders } from '@topos/ui/icons.js';
import { useCallback, useEffect, useState } from 'react';

import type { ApprovalRule, SecurityAuditPage, SecurityAuditQuery } from '@topos/core/protocol';

import type { SecurityOverview } from '@/features/security/model/security-port.js';
import type { SandboxChoice } from '@/shared/lib/slash.js';
import { SecurityAdvancedPane } from '@/features/security/ui/SecurityAdvancedPane.js';
import { SecurityAuditPane } from '@/features/security/ui/SecurityAuditPane.js';
import { SecurityOverviewPane } from '@/features/security/ui/SecurityOverviewPane.js';
import { SecurityRuleCreate } from '@/features/security/ui/SecurityRuleCreate.js';
import { SecurityRulesPane } from '@/features/security/ui/SecurityRulesPane.js';
import type { SecurityPort } from '@/features/security/model/security-port.js';
import styles from '@/features/security/ui/security-center.module.css';

type SecurityTab = 'overview' | 'rules' | 'audit' | 'advanced';
const EMPTY_AUDIT: SecurityAuditPage = { items: [], total: 0, page: 1, pageSize: 50 };
const TABS = [
  { id: 'overview', label: '概览', icon: ShieldCheck },
  { id: 'rules', label: '审批规则', icon: ListChecks },
  { id: 'audit', label: '审计日志', icon: FileText },
  { id: 'advanced', label: '高级设置', icon: Sliders },
] as const;

export function SecurityCenter(props: {
  readonly initialTab?: SecurityTab;
  readonly port: SecurityPort;
  readonly sandboxMode: SandboxChoice;
  readonly onOpenPlugins?: (() => void) | undefined;
}) {
  const [tab, setTab] = useState<SecurityTab>(props.initialTab ?? 'overview');
  useEffect(() => {
    setTab(props.initialTab ?? 'overview');
  }, [props.initialTab]);
  const [overview, setOverview] = useState<SecurityOverview | null>(null);
  const [rules, setRules] = useState<readonly ApprovalRule[]>([]);
  const [audit, setAudit] = useState<SecurityAuditPage>(EMPTY_AUDIT);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const refresh = useCallback(async () => {
    setError('');
    try {
      const [nextOverview, nextRules] = await Promise.all([
        props.port.loadOverview(),
        props.port.loadRules(),
      ]);
      setOverview(nextOverview);
      setRules(nextRules);
    } catch (cause) {
      setError(
        `安全治理数据读取失败：${cause instanceof Error ? cause.message : String(cause)} 请确认后台服务可用后重试。`,
      );
    } finally {
      setLoading(false);
    }
  }, [props.port]);
  const loadAudit = useCallback(
    async (query: SecurityAuditQuery = {}) => {
      try {
        setAudit(await props.port.loadAudit({ pageSize: 50, ...query }));
      } catch (cause) {
        setError(
          `审计日志读取失败：${cause instanceof Error ? cause.message : String(cause)} 请稍后重试。`,
        );
      }
    },
    [props.port],
  );
  useEffect(() => {
    void refresh();
  }, [refresh]);
  useEffect(() => {
    if (tab === 'audit') {
      void loadAudit();
    }
  }, [loadAudit, tab]);
  if (loading) {
    return (
      <div data-security-loading>
        <WaitSkeleton label="正在读取安全中心" />
      </div>
    );
  }
  if (overview === null) {
    return (
      <Alert
        type="error"
        showIcon
        title={error || '安全治理数据不可用。'}
        action={
          <Button
            onClick={() => {
              setLoading(true);
              void refresh();
            }}
          >
            重试
          </Button>
        }
      />
    );
  }
  return (
    <div className={styles.center} data-security-center>
      {error === '' ? null : (
        <Alert closable type="error" showIcon title={error} onClose={() => setError('')} />
      )}
      <div data-settings-page-tabs>
        <ChoiceStrip
          label="权限与执行页面"
          kind="tabs"
          value={tab}
          items={TABS.map(({ id, label }) => ({ id, label }))}
          onChange={(id) => setTab(id as SecurityTab)}
        />
      </div>
      {tab === 'overview' ? (
        <SecurityOverviewPane
          overview={overview}
          port={props.port}
          sandboxMode={props.sandboxMode}
          onRefresh={refresh}
          onOpenPlugins={props.onOpenPlugins}
        />
      ) : null}
      {tab === 'rules' ? (
        <>
          {/*
           * 新建那张表排在列表**之前**：这一页此前只回答"已经有哪些规则"，
           * 而用户来这儿多半是因为刚被反复问烦了，想加一条。
           */}
          <SecurityRuleCreate
            port={props.port}
            allowHighRisk={overview.settings.allowHighRiskPersistentGrants}
            onSaved={refresh}
          />
          <SecurityRulesPane rules={rules} port={props.port} onRefresh={refresh} />
        </>
      ) : null}
      {tab === 'audit' ? (
        <SecurityAuditPane page={audit} port={props.port} onLoad={loadAudit} onRefresh={refresh} />
      ) : null}
      {tab === 'advanced' ? (
        <SecurityAdvancedPane settings={overview.settings} port={props.port} onRefresh={refresh} />
      ) : null}
    </div>
  );
}
