import type { TaskView } from './projection.js';

export const TASK_LIST_LABEL = '任务列表';
const DONE = new Set(['done', 'completed', 'failed', 'cancelled', 'interrupted']);
export const isDoneStatus = (status: string | undefined): boolean =>
  status !== undefined && DONE.has(status);

export function processState(status: string): string {
  const labels: Readonly<Record<string, string>> = {
    pending: '待办',
    in_progress: '运行中',
    running: '运行中',
    done: '已完成',
    completed: '已完成',
    blocked: '受阻',
    failed: '失败',
    interrupted: '已中断',
    cancelled: '已取消',
  };
  return labels[status] ?? status;
}

export function taskToneOf(status: string | undefined): string {
  if (status === 'done' || status === 'completed') {
    return 'green';
  }
  if (status === 'in_progress' || status === 'running') {
    return 'blue';
  }
  if (status === 'blocked') {
    return 'amber';
  }
  return status === 'failed' ? 'rose' : 'slate';
}

/** 工作项只认识自己的三种内建执行者；扩展执行者元数据来自其所有者。 */
export function assigneeLabelOf(assignee: string | undefined): string | undefined {
  if (assignee === undefined || assignee === 'self') {
    return undefined;
  }
  if (assignee === 'job') {
    return '后台作业';
  }
  return assignee === 'user' ? '待处理' : assignee;
}

export function assigneeToneOf(assignee: string | undefined): string {
  if (assignee === 'job') {
    return 'teal';
  }
  return assignee === 'user' ? 'amber' : 'slate';
}

export function workTitleOf(rows: readonly TaskView[], id: string): string | undefined {
  return rows.find((row) => row.workId === id)?.preview;
}
