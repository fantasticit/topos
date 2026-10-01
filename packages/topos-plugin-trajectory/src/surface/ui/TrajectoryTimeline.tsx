import type { TrajectoryLane, TrajectoryRecord } from '../../model/trajectory-model.js';
import styles from './trajectory-pane.module.css';

const LANES: readonly { lane: TrajectoryLane; label: string }[] = [
  { lane: 'input', label: '输入' },
  { lane: 'model', label: '模型' },
  { lane: 'tool', label: '工具' },
];

const MAX_MARKS = 180;

interface TimelineMark {
  readonly key: string;
  readonly lane: TrajectoryLane;
  readonly status: TrajectoryRecord['status'];
  readonly position: number;
}

function marksOf(records: readonly TrajectoryRecord[], mode: 'sequence' | 'duration') {
  const times = records.flatMap((record) =>
    record.startedAt === undefined ? [] : [record.startedAt],
  );
  const first = Math.min(...times);
  const last = Math.max(...times);
  const hasTimeRange = mode === 'duration' && Number.isFinite(first) && last > first;
  const binsPerLane = Math.max(1, Math.floor(MAX_MARKS / LANES.length));
  const marks = new Map<string, TimelineMark>();
  records.forEach((record, index) => {
    const fallback = index / Math.max(records.length - 1, 1);
    const position =
      hasTimeRange && record.startedAt !== undefined
        ? (record.startedAt - first) / (last - first)
        : fallback;
    const bin = Math.min(binsPerLane - 1, Math.floor(position * binsPerLane));
    const key = `${record.lane}:${String(bin)}`;
    const previous = marks.get(key);
    if (previous === undefined || previous.status === 'completed') {
      marks.set(key, { key, lane: record.lane, status: record.status, position });
    }
  });
  return [...marks.values()];
}

export function TrajectoryTimeline({
  records,
  mode,
}: {
  readonly records: readonly TrajectoryRecord[];
  readonly mode: 'sequence' | 'duration';
}) {
  const marks = marksOf(records, mode);
  return (
    <div className={styles.timeline} aria-label="轨迹概览" data-timeline-mode={mode}>
      {LANES.map(({ lane, label }) => (
        <div className={styles.timelineLane} data-trajectory-lane={lane} key={lane}>
          <span className={styles.laneLabel}>{label}</span>
          <div className={styles.laneTrack} aria-hidden="true">
            {marks.map((mark) =>
              mark.lane === lane ? (
                <span
                  className={styles.timelineMark}
                  data-lane={lane}
                  data-status={mark.status}
                  key={mark.key}
                  style={{ insetInlineStart: `${mark.position * 100}%` }}
                />
              ) : null,
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
