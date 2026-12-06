import { requiredString } from '@topos/core/plugin-control';
import { scopedDocuments, type PluginControlContext } from '@topos/plugin-node-api';
import type { AutomationStore } from '@topos/plugin-automation/node';

/**
 * 失败通知已送达到哪一条。借用清单已登记的本机配置命名空间（`declares.storage` 已满四项），
 * 文档名与同空间的模板、事件草稿、Webhook 文档都不相撞。
 */
export const FAILURE_NOTICE_DATA_DIR = 'automation-configuration';
const STATE_ID = 'failure-notices';

export const FAILURE_NOTICE_METHODS = [
  'automation.failure-notices.list',
  'automation.failure-notices.ack',
] as const;

export interface FailureNotice {
  readonly taskId: string;
  readonly name: string;
  readonly reason: string;
  readonly at: number;
}

interface NoticeState {
  /** 第一次启用失败通知的时刻；此前的失败不补发，免得一打开就涌出一串旧通知。 */
  readonly since: number;
  /** 每条任务已通知到的那次失败的时刻。 */
  readonly notified: Readonly<Record<string, number>>;
}

function stateOf(value: unknown): NoticeState | null {
  const raw = value as Partial<NoticeState> | undefined;
  return typeof raw?.since === 'number'
    ? { since: raw.since, notified: { ...(raw.notified ?? {}) } }
    : null;
}

/**
 * 待发的失败通知：每条任务只看**最新一条**运行记录，它是失败且还没通知过才算。
 * 同一任务连续失败因此只剩最新那一条。
 */
export async function pendingFailureNotices(
  tasks: AutomationStore,
  state: NoticeState,
): Promise<readonly FailureNotice[]> {
  const notices: FailureNotice[] = [];
  for (const task of await tasks.listTasks()) {
    const runs = await tasks.listRuns(task.taskId);
    const last = runs[runs.length - 1];
    const seen = Math.max(state.since, state.notified[task.taskId] ?? 0);
    if (last === undefined || last.status !== 'failed' || last.at <= seen) {
      continue;
    }
    notices.push({
      taskId: task.taskId,
      name: task.name,
      reason: (last.detail ?? '').trim().replace(/[。.]+$/u, ''),
      at: last.at,
    });
  }
  return notices;
}

export async function failureNoticeControl(
  context: Pick<PluginControlContext, 'runtime' | 'userId'>,
  tasks: AutomationStore,
  method: string,
  params: Record<string, unknown>,
  now: () => number = Date.now,
): Promise<unknown> {
  const docs = scopedDocuments<NoticeState>(
    context as PluginControlContext,
    FAILURE_NOTICE_DATA_DIR,
  );
  const record = await docs.read(STATE_ID);
  const state = stateOf(record?.value);
  if (method === 'automation.failure-notices.list') {
    if (state === null) {
      await docs.write(STATE_ID, record?.revision ?? 0, { since: now(), notified: {} });
      return { notices: [] };
    }
    return { notices: await pendingFailureNotices(tasks, state) };
  }
  const taskId = requiredString(params, 'taskId');
  const at = typeof params.at === 'number' ? params.at : now();
  const base = state ?? { since: now(), notified: {} };
  await docs.write(STATE_ID, record?.revision ?? 0, {
    ...base,
    notified: { ...base.notified, [taskId]: Math.max(at, base.notified[taskId] ?? 0) },
  });
  return { acknowledged: true };
}
