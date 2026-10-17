/**
 * **激活后先为自己占着的会话报一份队列快照**（C8-6，S-APP-14 的另一半）。
 *
 * 宿主重启之后，平台在本插件发布过快照之前把这类会话的排队条画成「正在恢复」占位（平台推断）。此前
 * 本插件只在任务状态变化时发布，一条安静的会话会一直停在占位上。这里在用户作用域打开、运行时恢复完
 * 之后，逐条读出固定执行引擎的绑定（整条会话归本插件、归属事实是本插件），按绑定上那条任务的排队
 * 报一份快照——**空队列也报**：「没有排队」本身就是要交给界面的那个事实。
 *
 * 召唤来的绑定不在此列：它们不写归属，平台不为它们画占位。
 */
import type { DocStore } from '@topos/core';
import type { PluginSessionControl } from '@topos/plugin-node-api';

import { userPrefix, WORKSPACE_BRANCH } from '../../scope.js';
import { readExternalBinding } from '../../session-binding.js';
import type { ExternalTask } from '../../task-types.js';

interface HeldQueuePorts {
  readonly userId: string;
  readonly docs: DocStore;
  readonly control: PluginSessionControl;
  readonly task: (taskId: string, sessionId: string, workspaceId: string) => Promise<ExternalTask>;
}

function bindingRefOf(raw: string | null): { sessionId: string; workspaceId: string } | undefined {
  if (raw === null) {
    return undefined;
  }
  try {
    const parsed = JSON.parse(raw) as { sessionId?: unknown; workspaceId?: unknown };
    return typeof parsed.sessionId === 'string' && typeof parsed.workspaceId === 'string'
      ? { sessionId: parsed.sessionId, workspaceId: parsed.workspaceId }
      : undefined;
  } catch {
    return undefined;
  }
}

async function queueOf(
  ports: HeldQueuePorts,
  taskId: string | undefined,
  ref: { sessionId: string; workspaceId: string },
) {
  if (taskId === undefined) {
    return [];
  }
  try {
    const task = await ports.task(taskId, ref.sessionId, ref.workspaceId);
    return task.status === 'awaiting-authorization'
      ? []
      : task.queue.map((item) => ({
          id: item.id,
          text: item.sourceText ?? item.text,
          at: item.at,
        }));
  } catch {
    // 任务记录读不出：照实报「没有排队」，不让界面停在占位上。
    return [];
  }
}

/** 逐条报；一条报不出不拖累别的会话。 */
export async function publishHeldQueues(ports: HeldQueuePorts): Promise<void> {
  const prefix = `${userPrefix(ports.userId)}/${WORKSPACE_BRANCH}`;
  for (const key of await ports.docs.list(prefix)) {
    if (!key.includes('/sessions/') || !key.endsWith('.json')) {
      continue;
    }
    const ref = bindingRefOf(await ports.docs.read(key));
    if (ref === undefined) {
      continue;
    }
    try {
      const binding = await readExternalBinding(ports.docs, ref.sessionId, {
        userId: ports.userId,
        workspaceId: ref.workspaceId,
      });
      if (binding === undefined || binding.summoned !== undefined) {
        continue;
      }
      ports.control.publishQueue(ref, await queueOf(ports, binding.taskId, ref));
    } catch {
      // 平台不认（归属已是别的插件）或绑定作用域不符：跳过这一条。
    }
  }
}
