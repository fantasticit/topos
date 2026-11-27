import type {
  PluginBackgroundServiceContribution,
  PluginControlContribution,
  PluginControlContext,
} from '@topos/plugin-node-api';
import type { Conversation } from './types.js';

/** 终态事件驱动对账；启动读取持久账本，关闭只取消本插件创建的执行。 */
export function companionBackground(
  control: PluginControlContribution,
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
      const off = context.agent?.subscribe(() => {
        queue = queue.then(recover).catch(() => undefined);
      });
      await recover();
      return {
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
