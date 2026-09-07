import { Alert, Button, Input, Select, Tag } from 'antd';
import { ChevronLeft, ChevronRight, FileJson2, ListPlus } from 'lucide-react';
import { useState } from 'react';

import type {
  ApprovalDecisionSource,
  ApprovalMatcher,
  SecurityAuditEvent,
  SecurityAuditPage,
  SecurityAuditQuery,
} from '@topos/core/protocol';

import {
  approvalDecisionLabel,
  approvalResourceLabel,
} from '@/features/security/model/security-center-view.js';
import type { SecurityPort } from '@/features/security/model/security-port.js';
import { useSecurityOperation } from '@/features/security/application/use-security-operation.js';
import styles from '@/features/security/ui/security-center.module.css';

export function SecurityAuditPane(props: {
  readonly page: SecurityAuditPage;
  readonly port: SecurityPort;
  readonly onLoad: (query: SecurityAuditQuery) => Promise<void>;
  readonly onRefresh?: () => Promise<void>;
}) {
  const { busy, error, perform } = useSecurityOperation();
  const [selected, setSelected] = useState<SecurityAuditEvent | null>(null);
  const [rawVisible, setRawVisible] = useState(false);
  const [decision, setDecision] = useState<string>('all');
  const [source, setSource] = useState<string>('all');
  const [resource, setResource] = useState<string>('all');
  const [workspaceId, setWorkspaceId] = useState(props.port.workspaceId ?? '');
  const [sessionId, setSessionId] = useState('');
  const [toolName, setToolName] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  const queryOf = (
    page: number,
    changes: Partial<SecurityAuditQuery> = {},
  ): SecurityAuditQuery => ({
    page,
    ...(workspaceId === '' ? { workspaceId: '' } : { workspaceId }),
    ...(sessionId === '' ? {} : { sessionId }),
    ...(toolName === '' ? {} : { toolName }),
    ...(resource === 'all' ? {} : { resourceKind: resource }),
    ...(decision === 'all' ? {} : { decision: decision as SecurityAuditEvent['decision'] }),
    ...(source === 'all' ? {} : { decisionSource: source as ApprovalDecisionSource }),
    ...(from === '' ? {} : { from: new Date(from).getTime() }),
    ...(to === '' ? {} : { to: new Date(to).getTime() }),
    ...changes,
  });
  const reload = (changes: Partial<SecurityAuditQuery> = {}) => {
    void props.onLoad(queryOf(1, changes));
  };
  const selectDecision = (value: string) => {
    setDecision(value);
    reload({
      decision: value === 'all' ? undefined : (value as SecurityAuditEvent['decision']),
    });
  };
  const selectSource = (value: string) => {
    setSource(value);
    reload({ decisionSource: value === 'all' ? undefined : (value as ApprovalDecisionSource) });
  };
  const selectResource = (value: string) => {
    setResource(value);
    reload({ resourceKind: value === 'all' ? undefined : value });
  };
  const open = (event: SecurityAuditEvent) => {
    setRawVisible(false);
    setSelected(event);
  };
  const createRule = (event: SecurityAuditEvent) => {
    const matcher = event.targetMatcher;
    if (
      matcher === undefined ||
      !props.port.workspaceId ||
      event.workspaceId !== props.port.workspaceId
    ) {
      return;
    }
    confirmOverlay({
      title: '从审计记录创建允许规则？',
      content: '新规则仅适用于当前工作区，并使用宿主记录的原始结构化范围。',
      okText: '创建规则',
      onOk: () =>
        perform(async () => {
          await props.port.saveRule({
            id: `audit-rule-${Date.now()}`,
            effect: 'allow',
            scope: 'workspace',
            matcher,
            enabled: true,
            createdAt: new Date().toISOString(),
            affectsUnattended: true,
          });
          await props.onRefresh?.();
        }),
    });
  };
  return (
    <div className={styles.stack} data-security-audit>
      {error !== '' ? <Alert type="error" role="alert" title={error} showIcon /> : null}
      <div className={styles.filters}>
        <Input
          aria-label="工作区"
          placeholder="全部工作区"
          value={workspaceId}
          onChange={(event) => setWorkspaceId(event.target.value)}
          onPressEnter={() => reload({ workspaceId })}
        />
        <Input
          aria-label="任务"
          placeholder="任务标识"
          value={sessionId}
          onChange={(event) => setSessionId(event.target.value)}
          onPressEnter={() => reload({ sessionId: sessionId || undefined })}
        />
        <Input
          aria-label="工具"
          placeholder="工具名称"
          value={toolName}
          onChange={(event) => setToolName(event.target.value)}
          onPressEnter={() => reload({ toolName: toolName || undefined })}
        />
        <Select
          aria-label="资源类别"
          value={resource}
          onChange={selectResource}
          options={[
            { value: 'all', label: '全部资源' },
            ...(
              [
                'path',
                'command',
                'command-pattern',
                'network',
                'external-tool',
                'bulk-delete',
                'quota',
                'exact-call',
              ] as ApprovalMatcher['kind'][]
            ).map((value) => ({ value, label: approvalResourceLabel(value) })),
          ]}
        />
        <Select
          aria-label="审批结论"
          value={decision}
          onChange={selectDecision}
          options={[
            { value: 'all', label: '全部结论' },
            { value: 'approved', label: '已批准' },
            { value: 'denied', label: '已拒绝' },
            { value: 'cancelled', label: '已取消' },
            { value: 'unavailable', label: '无应答通道' },
          ]}
        />
        <Select
          aria-label="裁决来源"
          value={source}
          onChange={selectSource}
          options={[
            { value: 'all', label: '全部来源' },
            { value: 'hard-protection', label: '强制保护' },
            { value: 'deny-rule', label: '拒绝规则' },
            { value: 'allow-rule', label: '允许规则' },
            { value: 'task-preapproval', label: '任务预批准' },
            { value: 'mode-policy', label: '模式策略' },
            { value: 'user', label: '人工裁决' },
            { value: 'no-channel', label: '无应答通道' },
            { value: 'audit-failure', label: '审计故障' },
          ]}
        />
        <Input
          aria-label="开始时间"
          type="datetime-local"
          value={from}
          onChange={(event) => setFrom(event.target.value)}
        />
        <Input
          aria-label="结束时间"
          type="datetime-local"
          value={to}
          onChange={(event) => setTo(event.target.value)}
        />
        <Button onClick={() => reload()}>应用筛选</Button>
        <span className={styles.total}>
          共 {props.page.total} 条，每页 {props.page.pageSize} 条
        </span>
      </div>
      <div className={styles.auditList}>
        {props.page.items.map((event) => (
          <Button
            type="text"
            key={`${event.id}:${event.type}:${event.at}`}
            className={styles.auditRow ?? ''}
            data-audit-event={event.id}
            onClick={() => open(event)}
          >
            <time>{new Date(event.at).toLocaleString()}</time>
            <strong>{event.actionSummary}</strong>
            <span>{event.targetSummary ?? '目标未提供'}</span>
            <Tag>{approvalDecisionLabel(event)}</Tag>
            <small>{event.execution?.status ?? '尚无执行结果'}</small>
          </Button>
        ))}
      </div>
      <div className={styles.pagination}>
        <Button
          icon={<ChevronLeft size={14} />}
          disabled={props.page.page <= 1}
          onClick={() => void props.onLoad(queryOf(props.page.page - 1))}
        >
          上一页
        </Button>
        <span>第 {props.page.page} 页</span>
        <Button
          icon={<ChevronRight size={14} />}
          disabled={props.page.page * props.page.pageSize >= props.page.total}
          onClick={() => void props.onLoad(queryOf(props.page.page + 1))}
        >
          下一页
        </Button>
      </div>
      <AppDrawer
        open={selected !== null}
        size={620}
        title="审计详情"
        onClose={() => setSelected(null)}
      >
        {selected === null ? null : (
          <div className={styles.detail}>
            {error !== '' ? <Alert type="error" role="alert" title={error} showIcon /> : null}
            <dl>
              <div>
                <dt>审计编号</dt>
                <dd>{selected.id}</dd>
              </div>
              <div>
                <dt>任务</dt>
                <dd>{selected.sessionId ?? '未关联任务'}</dd>
              </div>
              <div>
                <dt>工具</dt>
                <dd>{selected.toolName ?? '未提供'}</dd>
              </div>
              <div>
                <dt>目标</dt>
                <dd>{selected.targetSummary ?? '未提供'}</dd>
              </div>
            </dl>
            <section data-audit-chain>
              <h3>规则匹配与调用链</h3>
              <ol>
                {(selected.chain ?? []).map((entry) => (
                  <li key={entry}>{entry}</li>
                ))}
              </ol>
            </section>
            <Button
              icon={<ListPlus size={14} />}
              disabled={
                busy ||
                selected.targetMatcher === undefined ||
                !props.port.workspaceId ||
                selected.workspaceId !== props.port.workspaceId
              }
              data-audit-create-rule
              onClick={() => createRule(selected)}
            >
              从此记录创建工作区规则
            </Button>
            {!props.port.workspaceId || selected.workspaceId !== props.port.workspaceId ? (
              <p role="status">
                请切换到此记录所属的工作区，再创建工作区规则；来源未知的记录不能创建规则。
              </p>
            ) : null}
            <Button
              icon={<FileJson2 size={14} />}
              data-reveal-audit-raw
              onClick={() => setRawVisible((value) => !value)}
            >
              {rawVisible ? '收起完整原始入参' : '展示完整原始入参'}
            </Button>
            {rawVisible ? (
              <pre className={styles.raw} data-audit-raw>
                {JSON.stringify(selected.rawInput, null, 2)}
              </pre>
            ) : null}
          </div>
        )}
      </AppDrawer>
    </div>
  );
}

import { confirmOverlay, AppDrawer } from '@/shared/ui/AppOverlay.js';
