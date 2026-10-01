import type { TrajectoryRecord } from './trajectory-model.js';

function searchableTextOf(record: TrajectoryRecord): string {
  return `${record.title} ${record.summary} ${JSON.stringify(record.detail)}`.toLocaleLowerCase();
}

export function filterTrajectory(
  records: readonly TrajectoryRecord[],
  query: string,
): readonly TrajectoryRecord[] {
  const normalized = query.trim().toLocaleLowerCase();
  if (normalized === '') {
    return records;
  }
  return records.filter((record) => searchableTextOf(record).includes(normalized));
}
