import type { StalledWorkDispatch } from './executors.js';
import type { WorkItem, WorkStore } from './types.js';

export type StalledRollback =
  | { readonly kind: 'rolled-back' }
  | { readonly kind: 'kept'; readonly why: 'changed' | 'running' }
  | { readonly kind: 'failed'; readonly message: string };

/** 信封按完整结构比对，不认识执行者领域，且对象键的插入顺序不改变身份。 */
function sameValue(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) {
    return true;
  }
  if (left === null || right === null || typeof left !== 'object' || typeof right !== 'object') {
    return false;
  }
  if (Array.isArray(left) !== Array.isArray(right)) {
    return false;
  }
  const a = left as Record<string, unknown>;
  const b = right as Record<string, unknown>;
  return (
    Object.keys(a).length === Object.keys(b).length &&
    Object.keys(a).every((key) => Object.hasOwn(b, key) && sameValue(a[key], b[key]))
  );
}

/** 派发已落盘却无法启动：仅当仍在进行中、归属未变且无在飞执行时记为失败。 */
export async function rollbackStalled(input: {
  readonly store: WorkStore;
  readonly dispatched: WorkItem;
  readonly inFlight: () => readonly string[];
  readonly reason: string;
}): Promise<StalledRollback> {
  if (input.inFlight().includes(input.dispatched.id)) {
    return { kind: 'kept', why: 'running' };
  }
  try {
    const current = (await input.store.load()).find((item) => item.id === input.dispatched.id);
    if (
      current === undefined ||
      current.status !== 'in_progress' ||
      !sameValue(current.assignee, input.dispatched.assignee)
    ) {
      return { kind: 'kept', why: 'changed' };
    }
    const result = await input.store.apply([
      { kind: 'update', id: current.id, status: 'failed', terminalReason: input.reason },
    ]);
    return result.ok ? { kind: 'rolled-back' } : { kind: 'failed', message: result.message };
  } catch (error) {
    return { kind: 'failed', message: error instanceof Error ? error.message : String(error) };
  }
}

/** 四种真实善后结果分别给出可操作的下一步。 */
export function rollbackNote(rollback: StalledRollback): string {
  if (rollback.kind === 'rolled-back') {
    return '该项已记为失败并让出「进行中」的名额，请在「任务列表」中确认后重新指派或重试。';
  }
  if (rollback.kind === 'failed') {
    return `该项仍停留在「进行中」（${rollback.message}），请在「任务列表」中手动关闭该项。`;
  }
  return rollback.why === 'running'
    ? '该项此刻另有正在执行的负责人，状态保持不变；请在「任务列表」中确认它的进度。'
    : '该项在此期间已被改动，状态保持不变；请在「任务列表」中确认它的当前状态。';
}

/** 不透明派发键不是产品名称；原始启动错误与工作项标识仍保留用于定位。 */
export function stalledMessage(stalled: StalledWorkDispatch, rollback: StalledRollback): string {
  const said =
    stalled.kind === 'unregistered'
      ? `工作项 ${stalled.workId} 未能启动，当前未提供所需的执行能力。`
      : `工作项 ${stalled.workId} 未能启动：${stalled.message}。`;
  return `${said}${rollbackNote(rollback)}`;
}
