import type { PluginProcessTaskAccess } from '@topos/plugin-node-api';
import type { ToposHost } from './host.js';

type Attachment = Awaited<ReturnType<PluginProcessTaskAccess['open']>>;
const closedWorkspaces = new WeakMap<ToposHost, Set<string>>();

export function reopenWorkspaceProcessTasks(host: ToposHost, workspaceId: string): void {
  closedWorkspaces.get(host)?.delete(workspaceId);
}

const attachments = new WeakMap<ToposHost, Map<string, Set<() => Promise<void>>>>();

export async function closeWorkspaceProcessTasks(
  host: ToposHost,
  workspaceId: string,
): Promise<void> {
  const closed = closedWorkspaces.get(host) ?? new Set<string>();
  closedWorkspaces.set(host, closed);
  closed.add(workspaceId);
  const pending = attachments.get(host)?.get(workspaceId);
  await Promise.all([...(pending ?? [])].map((close) => close()));
}

/** 在任何异步解析之前登记，关闭与附件打开交错时也等待并回收迟到结果。 */
export async function trackWorkspaceProcessTask(
  host: ToposHost,
  workspaceId: string,
  open: (release: () => void) => Promise<Attachment>,
): Promise<Attachment> {
  if (closedWorkspaces.get(host)?.has(workspaceId)) {
    throw new Error('工作区已关闭，请重新打开工作区后重试。');
  }
  const workspaces = attachments.get(host) ?? new Map<string, Set<() => Promise<void>>>();
  attachments.set(host, workspaces);
  const tasks = workspaces.get(workspaceId) ?? new Set<() => Promise<void>>();
  workspaces.set(workspaceId, tasks);
  let closed = false;
  let closing: Promise<void> | undefined;
  const release = () => {
    tasks.delete(close);
    if (tasks.size === 0 && workspaces.get(workspaceId) === tasks) {
      workspaces.delete(workspaceId);
    }
  };
  const close = () => {
    closed = true;
    closing ??= opened
      .then(
        (attachment) => attachment.close(),
        () => undefined,
      )
      .finally(release);
    return closing;
  };
  tasks.add(close);
  const opened = open(release);
  try {
    const attachment = await opened;
    if (closed) {
      await close();
      throw new Error('工作区已关闭，执行附件未启动，请重新打开工作区。');
    }
    return { processes: attachment.processes, close };
  } catch (error) {
    release();
    throw error;
  }
}
