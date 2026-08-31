import { projectWork, type TaskView } from '@/ui/projection';
export function rowsOf(items: readonly Record<string, unknown>[]): readonly TaskView[] {
  return projectWork({ type: 'work.delta', added: items }, { seq: 1, ownedRows: [] }).flatMap(
    (change) => (change.op === 'upsert' ? [change.row.payload as TaskView] : []),
  );
}
