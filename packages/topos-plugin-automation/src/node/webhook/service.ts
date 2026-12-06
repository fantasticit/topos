import type { AutomationTask } from '@topos/plugin-automation';
import type { AutomationStore, ScheduleDispatch } from '@topos/plugin-automation/node';

import type { AutomationOwner } from '../host-context.js';
import { provideAutomationWebhook, type AutomationWebhookService } from '../host-state.js';
import { createManualRun } from '../manual-run.js';
import { createWebhookServer, type WebhookServerDeps } from './server.js';
import { webhookStore, type WebhookStore } from './store.js';

export interface WebhookServiceOptions {
  readonly readTask: (taskId: string) => Promise<AutomationTask | null>;
  readonly store: WebhookStore;
  /** 以 Webhook 为来源提交一次运行；与「立即运行」同一条路径与重叠规则。 */
  readonly run: (taskId: string) => Promise<unknown>;
  readonly now: () => number;
  readonly onError: (error: unknown) => void;
}

/** 把任务文档、密钥与运行提交接到本机 Webhook 服务上。 */
export function webhookDepsOf(options: WebhookServiceOptions): WebhookServerDeps {
  return {
    async target(taskId) {
      const task = await options.readTask(taskId);
      if (task === null || task.trigger.kind !== 'webhook') {
        return null;
      }
      const secret = await options.store.secret(taskId, true);
      return secret === null ? null : { secret, enabled: task.enabled };
    },
    async reject(taskId, reason, remote) {
      await options.store.recordRejection(taskId, { at: options.now(), reason, remote });
    },
    async trigger(taskId) {
      await options.store.recordCall(taskId, options.now());
      try {
        await options.run(taskId);
        return true;
      } catch (error) {
        options.onError(error);
        return false;
      }
    },
    onError: options.onError,
  };
}

/**
 * 后台服务启动时按需开监听；任务或设置改动后由控制方法 `reconfigure` 重新读取并重启。
 * 一条 Webhook 任务都没有时不占端口——没人用的监听只是多出来的暴露面。
 */
export async function startWebhookService(
  options: WebhookServiceOptions & { readonly hasWebhookTasks: () => Promise<boolean> },
): Promise<AutomationWebhookService & { close(): Promise<void> }> {
  const server = createWebhookServer(webhookDepsOf(options));
  const reconfigure = async () => {
    if (!(await options.hasWebhookTasks())) {
      await server.stop();
      return server.state();
    }
    return server.restart(await options.store.settings());
  };
  await reconfigure();
  return { state: server.state, reconfigure, close: server.stop };
}

/** 后台服务里的那一段装配：Webhook 运行走与「立即运行」同一条提交路径，只换来源前缀。 */
export async function startAutomationWebhook(input: {
  readonly owner: AutomationOwner;
  readonly store: AutomationStore;
  readonly dispatch: ScheduleDispatch;
  readonly now: () => number;
  readonly guard: <T>(work: () => Promise<T>) => Promise<T>;
}): Promise<{ close(): Promise<void> }> {
  const { owner, store, now } = input;
  const run = createManualRun({ store, dispatch: input.dispatch, now, source: 'webhook' });
  const service = await startWebhookService({
    readTask: (taskId) => store.readTask(taskId),
    hasWebhookTasks: async () =>
      (await store.listTasks()).some((task) => task.trigger.kind === 'webhook'),
    store: webhookStore({ runtime: owner.process, userId: owner.userId }),
    run: (taskId) => input.guard(() => run(taskId)),
    now,
    onError: (error) => {
      process.stderr.write(`[topos-plugin-automation] Webhook 调用处理失败：${String(error)}\n`);
    },
  });
  const revoke = provideAutomationWebhook(owner, service);
  return {
    async close() {
      revoke();
      await service.close();
    },
  };
}
