import { WarningCircle } from '@phosphor-icons/react';
import { mentionPlainText } from '@topos/ui/shared/lib/mention.js';
import { MentionText } from '@topos/ui/shared/ui/MentionText.js';
import { Button } from '@topos/ui/controls.js';
import { useMemo, useState, type UIEvent } from 'react';
import type { TrajectoryRecord, TrajectoryRun } from '../../model/trajectory-model.js';
import { durationText, timingStateOf, timingTextOf } from './trajectory-time.js';
import styles from './trajectory-pane.module.css';

const HEADER_HEIGHT = 54;
const ROW_HEIGHT = 38;
const OVERSCAN = 160;

const statusText = (status: TrajectoryRun['status']) => {
  switch (status) {
    case 'completed':
      return undefined;
    case 'running':
      return '进行中';
    case 'interrupted':
      return '已中断';
    case 'error':
      return '运行失败';
    case 'incomplete':
      return '记录不完整';
  }
};

interface TrajectoryLedgerProps {
  readonly runs: readonly TrajectoryRun[];
  readonly records: readonly TrajectoryRecord[];
  readonly selectedId: string | undefined;
  readonly onSelect: (record: TrajectoryRecord, node: HTMLElement) => void;
}

type LedgerItem =
  | {
      readonly kind: 'header';
      readonly key: string;
      readonly run: TrajectoryRun;
      readonly top: number;
    }
  | {
      readonly kind: 'record';
      readonly key: string;
      readonly record: TrajectoryRecord;
      readonly top: number;
    };

function ledgerItems(runs: readonly TrajectoryRun[], records: readonly TrajectoryRecord[]) {
  const byId = new Map(records.map((record) => [record.id, record]));
  const items: LedgerItem[] = [];
  let top = 0;
  for (const run of runs) {
    const runRecords = run.recordIds.flatMap((id) => {
      const found = byId.get(id);
      return found === undefined ? [] : [found];
    });
    if (runRecords.length === 0) {
      continue;
    }
    items.push({ kind: 'header', key: `header:${run.key}`, run, top });
    top += HEADER_HEIGHT;
    for (const record of runRecords) {
      items.push({ kind: 'record', key: record.id, record, top });
      top += ROW_HEIGHT;
    }
  }
  return { items, height: top };
}

function RunHeader({ run, top }: { readonly run: TrajectoryRun; readonly top: number }) {
  const state = statusText(run.status);
  return (
    <header className={styles.runHeader} data-run-status={run.status} style={{ top }}>
      <div>
        <strong>第 {String(run.index + 1)} 次运行</strong>
        <span>
          {String(run.turns)} 轮 · {String(run.steps ?? 0)} 次模型请求
        </span>
      </div>
      <div className={styles.runMeta}>
        {state === undefined ? null : (
          <span className={styles.runState}>
            <WarningCircle aria-hidden size={15} weight="fill" />
            {state}
          </span>
        )}
        <time>{run.durationMs === undefined ? '未记录' : durationText(run.durationMs)}</time>
      </div>
    </header>
  );
}

function RecordRow({
  record,
  selected,
  top,
  onSelect,
}: {
  readonly record: TrajectoryRecord;
  readonly selected: boolean;
  readonly top: number;
  readonly onSelect: (record: TrajectoryRecord, node: HTMLElement) => void;
}) {
  return (
    <Button
      aria-label={`${record.title}：${mentionPlainText(record.summary)}`}
      className={styles.recordRow ?? ''}
      data-lane={record.lane}
      data-selected={String(selected)}
      data-status={record.status}
      onClick={(event) => onSelect(record, event.currentTarget)}
      style={{ top }}
      type="text"
    >
      <span className={styles.recordType}>{record.title}</span>
      <span className={styles.recordSummary}>
        <MentionText text={record.summary} />
      </span>
      <span className={styles.recordMeta} data-timing-state={timingStateOf(record)}>
        {record.status === 'completed' ? null : (
          <span className={styles.recordState}>{statusText(record.status)}</span>
        )}
        <time>{timingTextOf(record)}</time>
      </span>
    </Button>
  );
}

export function TrajectoryLedger(props: TrajectoryLedgerProps) {
  const model = useMemo(() => ledgerItems(props.runs, props.records), [props.records, props.runs]);
  const [window, setWindow] = useState({ top: 0, height: 640 });
  const start = Math.max(0, window.top - OVERSCAN);
  const end = window.top + window.height + OVERSCAN;
  const visible = model.items.filter((item) => {
    const height = item.kind === 'header' ? HEADER_HEIGHT : ROW_HEIGHT;
    return item.top + height >= start && item.top <= end;
  });
  const onScroll = (event: UIEvent<HTMLDivElement>) => {
    const node = event.currentTarget;
    setWindow({ top: node.scrollTop, height: node.clientHeight || 640 });
  };

  return (
    <div className={styles.ledger} data-trajectory-ledger="true" onScroll={onScroll}>
      <div className={styles.ledgerCanvas} style={{ height: model.height }}>
        {visible.map((item) =>
          item.kind === 'header' ? (
            <RunHeader key={item.key} run={item.run} top={item.top} />
          ) : (
            <RecordRow
              key={item.key}
              onSelect={props.onSelect}
              record={item.record}
              selected={item.record.id === props.selectedId}
              top={item.top}
            />
          ),
        )}
      </div>
    </div>
  );
}
