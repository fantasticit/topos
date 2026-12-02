import { mentionPlainText } from '@topos/ui/shared/lib/mention.js';
import { Button } from '@topos/ui/controls.js';
import type { CSSProperties } from 'react';
import type { TrajectoryLane, TrajectoryRecord } from '../../model/trajectory-model.js';
import { durationText } from './trajectory-time.js';
import styles from './trajectory-pane.module.css';

const LANES: readonly { lane: TrajectoryLane; label: string }[] = [
  { lane: 'input', label: '输入' },
  { lane: 'model', label: '模型' },
  { lane: 'tool', label: '工具' },
];
const MAX_MARKS = 180;
const TICK_COUNT = 5;

type TimelineMode = 'sequence' | 'duration';
type MarkKind = 'event' | 'instant' | 'span';

interface TimelineMark {
  readonly key: string;
  readonly record: TrajectoryRecord;
  readonly recordId: string;
  readonly lane: TrajectoryLane;
  readonly status: TrajectoryRecord['status'];
  readonly kind: MarkKind;
  readonly startRatio: number;
  readonly durationRatio?: number | undefined;
}

interface TimelineModel {
  readonly coordinateSystem: 'sequence' | 'time' | 'unavailable';
  readonly marks: readonly TimelineMark[];
  readonly omittedCount: number;
  readonly rangeMs?: number | undefined;
}

const ratioText = (value: number): string => value.toFixed(6);
const positiveDurationOf = (record: TrajectoryRecord): number | undefined =>
  record.durationMs !== undefined && Number.isFinite(record.durationMs) && record.durationMs > 0
    ? record.durationMs
    : undefined;

function binnedMarks<RecordType extends TrajectoryRecord>(
  records: readonly RecordType[],
  markOf: (record: RecordType, index: number) => TimelineMark,
): readonly TimelineMark[] {
  const binsPerLane = Math.max(1, Math.floor(MAX_MARKS / LANES.length));
  const marks = new Map<string, TimelineMark>();
  records.forEach((record, index) => {
    const mark = markOf(record, index);
    const bin = Math.min(binsPerLane - 1, Math.floor(mark.startRatio * binsPerLane));
    const key = `${record.lane}:${String(bin)}`;
    const previous = marks.get(key);
    if (previous === undefined || previous.status === 'completed') {
      marks.set(key, { ...mark, key });
    }
  });
  return [...marks.values()];
}

function sequenceModelOf(records: readonly TrajectoryRecord[]): TimelineModel {
  const denominator = Math.max(records.length - 1, 1);
  return {
    coordinateSystem: 'sequence',
    omittedCount: 0,
    marks: binnedMarks(records, (record, index) => ({
      key: record.id,
      record,
      recordId: record.id,
      lane: record.lane,
      status: record.status,
      kind: 'event',
      startRatio: index / denominator,
    })),
  };
}

function timeModelOf(records: readonly TrajectoryRecord[]): TimelineModel {
  const timed = records.filter(
    (record): record is TrajectoryRecord & { readonly startedAt: number } =>
      record.startedAt !== undefined && Number.isFinite(record.startedAt),
  );
  const omittedCount = records.length - timed.length;
  if (timed.length === 0) {
    return { coordinateSystem: 'unavailable', marks: [], omittedCount };
  }
  const first = Math.min(...timed.map((record) => record.startedAt));
  const last = Math.max(
    ...timed.map((record) => record.startedAt + (positiveDurationOf(record) ?? 0)),
  );
  const rangeMs = Math.max(last - first, 1);
  return {
    coordinateSystem: 'time',
    omittedCount,
    rangeMs,
    marks: binnedMarks(timed, (record) => {
      const duration = positiveDurationOf(record);
      return {
        key: record.id,
        record,
        recordId: record.id,
        lane: record.lane,
        status: record.status,
        kind: duration === undefined ? 'instant' : 'span',
        startRatio: (record.startedAt - first) / rangeMs,
        ...(duration === undefined ? {} : { durationRatio: duration / rangeMs }),
      };
    }),
  };
}

function timelineModelOf(records: readonly TrajectoryRecord[], mode: TimelineMode): TimelineModel {
  return mode === 'sequence' ? sequenceModelOf(records) : timeModelOf(records);
}

function markStyle(mark: TimelineMark): CSSProperties {
  return {
    insetInlineStart: `clamp(0px, ${String(mark.startRatio * 100)}%, calc(100% - 4px))`,
    ...(mark.durationRatio === undefined
      ? {}
      : {
          inlineSize: `min(max(3px, ${String(mark.durationRatio * 100)}%), calc(100% - ${String(mark.startRatio * 100)}%))`,
        }),
  };
}

function TimelineLanes({
  marks,
  onSelect,
  selectedId,
}: {
  readonly marks: readonly TimelineMark[];
  readonly onSelect: (record: TrajectoryRecord, node: HTMLElement) => void;
  readonly selectedId: string | undefined;
}) {
  return LANES.map(({ lane, label }) => (
    <div className={styles.timelineLane} data-trajectory-lane={lane} key={lane}>
      <span className={styles.laneLabel}>{label}</span>
      <div className={styles.laneTrack}>
        {marks.map((mark) =>
          mark.lane === lane ? (
            <Button
              aria-label={`${mark.record.title}：${mentionPlainText(mark.record.summary)}`}
              aria-current={mark.recordId === selectedId ? 'true' : undefined}
              className={styles.timelineMark ?? ''}
              data-duration-ratio={
                mark.durationRatio === undefined ? undefined : ratioText(mark.durationRatio)
              }
              data-lane={lane}
              data-mark-kind={mark.kind}
              data-record-id={mark.recordId}
              data-selected={String(mark.recordId === selectedId)}
              data-start-ratio={ratioText(mark.startRatio)}
              data-status={mark.status}
              data-timeline-record="true"
              key={mark.key}
              onClick={(event) => onSelect(mark.record, event.currentTarget)}
              style={markStyle(mark)}
              type="text"
            />
          ) : null,
        )}
      </div>
    </div>
  ));
}

function TimeAxis({ rangeMs }: { readonly rangeMs: number }) {
  return (
    <div className={styles.timeAxis} aria-hidden="true">
      {Array.from({ length: TICK_COUNT }, (_, index) => {
        const ratio = index / (TICK_COUNT - 1);
        return (
          <span
            className={styles.timeTick}
            data-time-tick="true"
            key={index}
            style={{ insetInlineStart: `${String(ratio * 100)}%` }}
          >
            {durationText(rangeMs * ratio)}
          </span>
        );
      })}
    </div>
  );
}

export function TrajectoryTimeline({
  records,
  mode,
  onSelect,
  selectedId,
}: {
  readonly records: readonly TrajectoryRecord[];
  readonly mode: TimelineMode;
  readonly onSelect: (record: TrajectoryRecord, node: HTMLElement) => void;
  readonly selectedId: string | undefined;
}) {
  const model = timelineModelOf(records, mode);
  return (
    <div
      className={styles.timeline}
      aria-label="轨迹概览"
      data-coordinate-system={model.coordinateSystem}
      data-omitted-count={model.omittedCount}
      data-time-range-ms={model.rangeMs}
      data-timeline-mode={mode}
    >
      {model.coordinateSystem === 'unavailable' ? (
        <div className={styles.timelineUnavailable} data-timeline-unavailable="true">
          当前记录没有可用的时间信息。请切换到“顺序”查看完整过程。
        </div>
      ) : (
        <>
          {mode === 'duration' ? (
            <div className={styles.timelineKey}>刻线表示瞬时记录，条形长度表示已记录耗时。</div>
          ) : null}
          <TimelineLanes marks={model.marks} onSelect={onSelect} selectedId={selectedId} />
          {model.rangeMs === undefined ? null : <TimeAxis rangeMs={model.rangeMs} />}
          {model.omittedCount > 0 ? (
            <div className={styles.timingNotice} data-timing-notice="true">
              {model.omittedCount} 条记录未包含发生时间，未纳入时间轴。
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
