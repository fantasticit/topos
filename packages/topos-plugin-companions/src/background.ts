import {
  createBackgroundLifecycle,
  type PluginBackgroundServiceContribution,
  type PluginControlContribution,
  type PluginControlContext,
} from '@topos/plugin-node-api';
import { companionStore } from './store.js';
import type { Conversation } from './types.js';

/** 终态事件驱动对账；启动读取持久账本，关闭只取消本插件创建的执行。 */
export function companionBackground(
  control: PluginControlContribution,
  lifecycle = createBackgroundLifecycle(),
): PluginBackgroundServiceContribution {
  return {
    async start(context) {
      let closed = false;
      let queue: Promise<unknown> = Promise.resolve();
      const contexts = async (): Promise<PluginControlContext[]> => {
        const workspaces = (await context.workspace?.list?.()) ?? [];
        return workspaces.map((one) => ({ ...context, workspaceId: one.id }));
      };
      const recover = async () => {
        if (closed) {
          return;
        }
        for (const env of await contexts()) {
          if (closed) {
            return;
          }
          await control.handle(env, 'conversations.recover', {});
        }
      };
      // 启动逐工作区核对已有档案，不创建默认档案，也不改变伙伴自身的归档状态。
      for (const env of await contexts()) {
        if (!env.runtime || !env.userId || !env.workspaceId) {
          continue;
        }
        const state = await companionStore(env.runtime.docs, env.userId, env.workspaceId).read();
        for (const one of state.companions.filter((item) => item.status !== 'deleted')) {
          await control.handle(env, 'companions.ensure-main', { id: one.id });
        }
      }
      const off = context.agent?.subscribe((event) => {
        if (event.type !== 'desktop' && !lifecycle.frozen) {
          queue = lifecycle.run(() => queue.then(recover)).catch(() => undefined);
        }
      });
      await recover();
      return {
        lifecycle,
        async close() {
          closed = true;
          off?.();
          for (const env of await contexts()) {
            const conversations = (await control.handle(
              env,
              'conversations.list',
              {},
            )) as Conversation[];
            for (const one of conversations) {
              await control.handle(env, 'conversations.stop', { id: one.id });
            }
          }
          await queue;
        },
      };
    },
  };
}
