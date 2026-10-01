import type { TrajectoryRecord } from '../../model/trajectory-model.js';

export type TrajectoryTimingState = 'duration' | 'instant' | 'unknown';

export function timingStateOf(record: TrajectoryRecord): TrajectoryTimingState {
  if (record.durationMs !== undefined) {
    return 'duration';
  }
  return record.startedAt === undefined ? 'unknown' : 'instant';
}

export function durationText(value: number): string {
  if (value < 1_000) {
    return `${String(Math.round(value))} 毫秒`;
  }
  return `${(value / 1_000).toFixed(value < 10_000 ? 2 : 1)} 秒`;
}

export function timingTextOf(record: TrajectoryRecord): string {
  switch (timingStateOf(record)) {
    case 'duration':
      return durationText(record.durationMs as number);
    case 'instant':
      return '瞬时记录';
    case 'unknown':
      return '未记录';
  }
}
