/**
 * **用户作用域运行时的宿主 I/O，由本插件从通用平台能力拼出来。**
 *
 * 组合根只交通用的用户资源（`PLUGIN_USER_RUNTIME_CAPABILITY`：存储、生命周期标识、工作区、
 * 安全审计、可选的进程启动口）与会话呈现端口；工作项帧怎么推、恢复失败怎么报、注入的进程
 * 怎么在作用域关闭时收回，都是本插件自己的事，宿主不再为本插件实现任何一格。
 */
import { openSessionContext, type AgentEvent } from '@topos/core';
import type {
  DuplexProcess,
  PluginSessionPresenter,
  PluginUserRuntime,
  ProcessLaunch,
} from '@topos/plugin-node-api';

import { externalAuditEvent } from '../audit-event.js';
import type { ExternalTask } from '../task-types.js';
import type { ExternalRuntimeHostOptions } from './host-runtime.js';
import { isExternalProcessAlive } from './process-alive.js';

/** 工作项帧只推给在线客户端（跑完就散），按委派会话分一轮，序号连续。 */
function workEmitter(presenter: PluginSessionPresenter | undefined) {
  return (task: ExternalTask) =>
    (event: AgentEvent): void => {
      if (presenter === undefined) {
        return;
      }
      // 只推不记：本插件这一代已排空时（停用、收场）呈现端口当场拒，帧本来就该散掉。
      Promise.resolve()
        .then(() =>
          presenter.present(
            { sessionId: task.ownerSessionId, workspaceId: task.workspaceId },
            [event],
            { runId: `work-${task.ownerSessionId}`, delivery: 'live' },
          ),
        )
        .catch(() => undefined);
    };
}

/**
 * 组合根注入的启动口包成本作用域的进程表：作用域关闭时停掉经它起的全部子进程，关闭后
 * 再起一律拒绝。组合根的监督器本身不归本插件关闭。
 */
export function scopedProcessLaunch(launch: (options: ProcessLaunch) => Promise<DuplexProcess>) {
  const active = new Set<DuplexProcess>();
  const launching = new Set<Promise<void>>();
  let closed = false;
  let closing: Promise<void> | undefined;
  const start = async (options: ProcessLaunch): Promise<DuplexProcess> => {
    if (closed) {
      throw new Error('外部任务进程作用域已关闭。');
    }
    let child: DuplexProcess | undefined;
    const pending = launch(options).then(async (launched) => {
      let stopping: Promise<void> | undefined;
      const scoped: DuplexProcess = {
        exited: launched.exited,
        write: (data) => launched.write(data),
        end: () => launched.end(),
        stop() {
          stopping ??= Promise.resolve().then(() => launched.stop());
          return stopping;
        },
      };
      child = scoped;
      if (closed) {
        await scoped.stop();
        return;
      }
      active.add(scoped);
      void scoped.exited.finally(() => active.delete(scoped));
    });
    launching.add(pending);
    try {
      await pending;
    } finally {
      launching.delete(pending);
    }
    if (child === undefined || closed) {
      throw new Error('外部任务进程作用域已关闭。');
    }
    return child;
  };
  const closeAll = async (): Promise<void> => {
    closed = true;
    await Promise.allSettled([...launching]);
    await Promise.allSettled([...active].map((child) => child.stop()));
    active.clear();
  };
  return Object.freeze({
    access: Object.freeze({ launch: start }),
    close(): Promise<void> {
      closing ??= closeAll();
      return closing;
    },
  });
}

export function externalUserRuntimeOptions(
  access: PluginUserRuntime,
  presenter: PluginSessionPresenter | undefined,
): ExternalRuntimeHostOptions {
  const processes = access.launch === undefined ? undefined : scopedProcessLaunch(access.launch);
  return {
    context: access.runtime,
    userId: access.userId,
    lifecycleId: access.lifecycleId,
    pid: access.pid,
    env: access.environment,
    ...(processes === undefined ? {} : { processes }),
    ownerAlive: isExternalProcessAlive,
    openWorkspace: (workspaceId) => access.openWorkspace(workspaceId),
    openSession: async (workspaceId, sessionId) =>
      openSessionContext(await access.openWorkspace(workspaceId), { sessionId }),
    emitWork: workEmitter(presenter),
    audit: (task, action, outcome) => access.audit(externalAuditEvent(task, action, outcome)),
    recoveryFailed: (taskId, error) =>
      process.stderr.write(`外部任务 ${taskId} 的文件与过程恢复未完成：${String(error)}\n`),
  };
}
