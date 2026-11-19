import { X } from '@phosphor-icons/react';
import { MentionText } from '@topos/ui/shared/ui/MentionText.js';
import { Button } from '@topos/ui/controls.js';
import { useState, type ComponentType } from 'react';
import type { TrajectoryRecord } from '../../model/trajectory-model.js';
import type { TrajectoryCodePreviewProps } from './TrajectoryPane.js';
import { timingStateOf, timingTextOf } from './trajectory-time.js';
import styles from './trajectory-pane.module.css';

type DetailTab = 'overview' | 'content' | 'reasoning' | 'calls' | 'input' | 'result' | 'source';

function tabsOf(record: TrajectoryRecord): readonly { id: DetailTab; label: string }[] {
  if (record.kind === 'tool' || record.kind === 'orphan-tool-result') {
    const tabs: { id: DetailTab; label: string }[] = [{ id: 'overview', label: '概述' }];
    if (record.kind === 'tool') {
      tabs.push({ id: 'input', label: '参数' });
    }
    if ('outcome' in record.detail || 'code' in record.detail || 'outputChars' in record.detail) {
      tabs.push({ id: 'result', label: '结果' });
    }
    tabs.push({ id: 'source', label: '来源' });
    return tabs;
  }
  if (record.kind === 'approval-requested') {
    return [
      { id: 'overview', label: '概述' },
      { id: 'content', label: '内容' },
      { id: 'input', label: '参数' },
      { id: 'source', label: '来源' },
    ];
  }
  return [
    { id: 'overview' as const, label: '概述' },
    ...(typeof record.detail['text'] === 'string'
      ? [{ id: 'content' as const, label: '内容' }]
      : []),
    ...(record.kind === 'assistant' && typeof record.detail['reasoning'] === 'string'
      ? [{ id: 'reasoning' as const, label: '思考' }]
      : []),
    ...(record.kind === 'assistant' && Array.isArray(record.detail['toolCalls'])
      ? [{ id: 'calls' as const, label: '调用' }]
      : []),
    { id: 'source' as const, label: '来源' },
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

function tabContent(
  record: TrajectoryRecord,
  tab: DetailTab,
  CodePreview: ComponentType<TrajectoryCodePreviewProps>,
) {
  if (tab === 'overview') {
    return (
      <dl className={styles.facts}>
        <div>
          <dt>状态</dt>
          <dd>{statusLabel(record.status)}</dd>
        </div>
        <div>
          <dt>时长</dt>
          <dd
            data-detail-duration="true"
            data-known={String(record.durationMs !== undefined)}
            data-timing-state={timingStateOf(record)}
          >
            {timingTextOf(record)}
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
    if ('input' in record.detail) {
      return <CodePreview name="trajectory-input.json" text={pretty(record.detail['input'])} />;
    }
    if (typeof record.detail['malformedInput'] === 'string') {
      return <CodePreview name="trajectory-input.txt" text={record.detail['malformedInput']} />;
    }
    if (!('input' in record.detail)) {
      return (
        <div className={styles.contentBlock} data-parameters-recorded="false">
          本次调用未记录参数
        </div>
      );
    }
  }
  if (tab === 'result') {
    const { outcome, code, outputPreview, outputChars, outputTruncated } = record.detail;
    return (
      <CodePreview
        name="trajectory-result.json"
        text={pretty({ outcome, code, outputPreview, outputChars, outputTruncated })}
      />
    );
  }
  if (tab === 'reasoning') {
    return (
      <CodePreview name="trajectory-reasoning.md" text={String(record.detail['reasoning'] ?? '')} />
    );
  }
  if (tab === 'calls') {
    return <CodePreview name="trajectory-calls.json" text={pretty(record.detail['toolCalls'])} />;
  }
  if (tab === 'source') {
    return <CodePreview name="trajectory-source.json" text={pretty(record.detail)} />;
  }
  return (
    <div className={styles.contentBlock}>
      <MentionText text={String(record.detail['text'] ?? record.summary)} />
    </div>
  );
}

export function TrajectoryDetail({
  codePreview,
  record,
  onClose,
}: {
  readonly codePreview: ComponentType<TrajectoryCodePreviewProps>;
  readonly record: TrajectoryRecord;
  readonly onClose: () => void;
}) {
  const tabs = tabsOf(record);
  const [tab, setTab] = useState<DetailTab>('overview');
  const active = tabs.some((candidate) => candidate.id === tab) ? tab : 'overview';
  const codeActive =
    active === 'calls' ||
    active === 'reasoning' ||
    (active === 'input' &&
      ('input' in record.detail || typeof record.detail['malformedInput'] === 'string')) ||
    active === 'result' ||
    active === 'source';
  return (
    <aside className={styles.detail} data-trajectory-detail="true">
      <header className={styles.detailHeader}>
        <div>
          <span className={styles.detailKind} data-lane={record.lane}>
            {record.title}
          </span>
          <strong>
            <MentionText text={record.summary} />
          </strong>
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
      <div className={styles.detailBody} data-code={String(codeActive)} role="tabpanel">
        {tabContent(record, active, codePreview)}
      </div>
    </aside>
  );
}
