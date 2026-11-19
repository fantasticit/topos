import { Empty, Tag } from 'antd';
import { Button } from '@topos/ui/controls.js';

import type { SecurityAuditEvent } from '@topos/core/protocol';

import {
  approvalDecisionLabel,
  approvalTargetLabel,
} from '@/features/security/model/security-center-view.js';
import styles from '@/features/security/ui/security-center.module.css';

function targetLabel(event: SecurityAuditEvent): string {
  if (event.targetMatcher?.kind === 'exact-call') {
    return `本次调用 · ${event.targetMatcher.toolId}`;
  }
  return event.targetMatcher === undefined
    ? (event.targetSummary ?? '未记录目标')
    : approvalTargetLabel(event.targetMatcher);
}

export function SecurityAuditList(props: {
  readonly items: readonly SecurityAuditEvent[];
  readonly onOpen: (event: SecurityAuditEvent) => void;
}) {
  if (props.items.length === 0) {
    return <Empty description="没有符合筛选条件的审计记录" />;
  }
  return (
    <div className={styles.auditList}>
      {props.items.map((event) => (
        <Button
          type="text"
          key={`${event.id}:${event.type}:${event.at}`}
          className={styles.auditRow ?? ''}
          data-audit-event={event.id}
          onClick={() => props.onOpen(event)}
        >
          <time dateTime={new Date(event.at).toISOString()}>
            {new Date(event.at).toLocaleString()}
          </time>
          <span className={styles.auditSummary}>
            <strong>{event.actionSummary}</strong>
            <span>{targetLabel(event)}</span>
          </span>
          <span className={styles.auditStatus}>
            {event.decision === undefined ? null : (
              <Tag data-audit-decision={event.decision}>{approvalDecisionLabel(event)}</Tag>
            )}
            {event.execution === undefined ? null : (
              <span data-audit-execution={event.execution.status}>
                {
                  { succeeded: '执行成功', failed: '执行失败', unknown: '执行结果未知' }[
                    event.execution.status
                  ]
                }
              </span>
            )}
          </span>
        </Button>
      ))}
    </div>
  );
}
