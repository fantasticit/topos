import { X } from '@phosphor-icons/react';
import { Button } from 'antd';
import { useState } from 'react';
import type { TrajectoryRecord } from '../../model/trajectory-model.js';
import styles from './trajectory-pane.module.css';

type DetailTab = 'overview' | 'content' | 'input' | 'result' | 'source';

function tabsOf(record: TrajectoryRecord): readonly { id: DetailTab; label: string }[] {
  if (record.kind === 'tool') {
    const tabs: { id: DetailTab; label: string }[] = [
      { id: 'overview', label: '概述' },
      { id: 'input', label: '参数' },
    ];
    if ('outcome' in record.detail || 'code' in record.detail || 'outputChars' in record.detail) {
      tabs.push({ id: 'result', label: '结果' });
    }
    return tabs;
  }
  return [
    { id: 'overview', label: '概述' },
    { id: 'content', label: '内容' },
    { id: 'source', label: '来源' },
  ];
}

const pretty = (value: unknown) => JSON.stringify(value, null, 2);

function statusLabel(status: TrajectoryRecord['status']) {
  switch (status) {
    case 'completed':
      return '已完成';
    case 'running':
      return '进行中';
    case 'interrupted':
      return '已中断';
    case 'error':
      return '运行失败';
    case 'incomplete':
      return '记录不完整';
  }
}

function tabContent(record: TrajectoryRecord, tab: DetailTab) {
  if (tab === 'overview') {
    return (
      <dl className={styles.facts}>
        <div>
          <dt>状态</dt>
          <dd>{statusLabel(record.status)}</dd>
        </div>
        <div>
          <dt>时长</dt>
          <dd data-detail-duration="true" data-known={String(record.durationMs !== undefined)}>
            {record.durationMs === undefined ? '未记录' : `${String(record.durationMs)} 毫秒`}
          </dd>
        </div>
        <div>
          <dt>来源</dt>
          <dd>会话记录 #{String(record.sourceSeq)}</dd>
        </div>
      </dl>
    );
  }
  if (tab === 'input') {
    return <pre className={styles.codeBlock}>{pretty(record.detail['input'])}</pre>;
  }
  if (tab === 'result') {
    const { outcome, code, outputChars } = record.detail;
    return <pre className={styles.codeBlock}>{pretty({ outcome, code, outputChars })}</pre>;
  }
  if (tab === 'source') {
    return <pre className={styles.codeBlock}>{pretty(record.detail)}</pre>;
  }
  return (
    <div className={styles.contentBlock}>{String(record.detail['text'] ?? record.summary)}</div>
  );
}

export function TrajectoryDetail({
  record,
  onClose,
}: {
  readonly record: TrajectoryRecord;
  readonly onClose: () => void;
}) {
  const tabs = tabsOf(record);
  const [tab, setTab] = useState<DetailTab>('overview');
  const active = tabs.some((candidate) => candidate.id === tab) ? tab : 'overview';
  return (
    <aside className={styles.detail} data-trajectory-detail="true">
      <header className={styles.detailHeader}>
        <div>
          <span className={styles.detailKind} data-lane={record.lane}>
            {record.title}
          </span>
          <strong>{record.summary}</strong>
        </div>
        <Button
          aria-label="关闭详情"
          className={styles.iconButton ?? ''}
          icon={<X aria-hidden size={18} />}
          onClick={onClose}
          type="text"
        />
      </header>
      <div className={styles.detailTabs} role="tablist">
        {tabs.map((candidate) => (
          <Button
            aria-selected={candidate.id === active}
            className={styles.detailTab ?? ''}
            key={candidate.id}
            onClick={() => setTab(candidate.id)}
            role="tab"
            type="text"
          >
            {candidate.label}
          </Button>
        ))}
      </div>
      <div className={styles.detailBody} role="tabpanel">
        {tabContent(record, active)}
      </div>
    </aside>
  );
}
