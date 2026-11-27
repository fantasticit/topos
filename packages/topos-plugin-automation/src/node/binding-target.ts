import { ControlError } from '@topos/core/plugin-control';
import { scopedDocuments } from '@topos/plugin-node-api';
import type { AutomationTask } from '../index.js';
import type { AutomationPlatformContext } from './host-context.js';
import { automationStoreFor } from './host-state.js';
export async function bindingTarget(
  context: AutomationPlatformContext,
  task: AutomationTask,
  fallback: string,
) {
  const binding = task.binding;
  if (binding === undefined || binding.kind === 'new') {
    return { sessionId: fallback, create: true, task };
  }
  const c = { home: context.runtime!.home, runtime: context.runtime, userId: context.userId };
  const store = scopedDocuments<{ sessionId: string; workspaceId: string }>(
    c,
    'automation-bindings',
  );
  const key = task.taskId;
  const stored = await store.read(key);
  const sessionId = binding.kind === 'existing' ? binding.sessionId! : stored?.value.sessionId;
  if (sessionId === undefined) {
    const value = { sessionId: fallback, workspaceId: task.workspaceId! };
    await store.write(key, 0, value);
    return {
      sessionId: fallback,
      create: true,
      task: { ...task, binding: { ...binding, sessionId: fallback } },
    };
  }
  if (stored !== null && stored.value.workspaceId !== task.workspaceId) {
    throw new ControlError('BINDING_SCOPE_MISMATCH', '绑定任务的工作区已变化，请重新绑定。');
  }
  if (!(await context.sessions?.exists?.(task.workspaceId!, sessionId))) {
    await automationStoreFor({ process: context.runtime!, userId: context.userId! }).updateTask(
      task.taskId,
      (current) => ({ ...current, enabled: false }),
    );
    throw new ControlError(
      'BINDING_TARGET_UNAVAILABLE',
      '目标任务已归档或不可访问，自动化已暂停。请恢复任务或重新绑定后启用。',
    );
  }
  const phase = context.agent?.session(sessionId)?.phase;
  if (phase !== 'idle' && phase !== 'error') {
    throw new ControlError(
      'BINDING_TARGET_BUSY',
      '目标任务正在运行或尚未打开，本轮未派发。请打开目标任务后重试。',
    );
  }
  return { sessionId, create: false, task: { ...task, binding: { ...binding, sessionId } } };
}
