import { runContribution } from '@topos/plugin-node-api';
import { companionStore } from './store.js';
import { active, companionOf, fail } from './validation.js';

/** 真实会话入口同样守住隔离，不能绕过控制面从普通输入入口继承共享记忆。 */
export const companionRunGuard = runContribution({
  materialize: () => ({}),
  async attach({ run, config }) {
    const workspace = run.session.workspace;
    const state = await companionStore(
      workspace.process.docs,
      workspace.userId,
      workspace.workspaceId,
    ).read();
    const link = state.links.find((one) => one.sessionId === run.session.log.sessionId);
    if (link !== undefined) {
      active(companionOf(state, link.companionId));
      try {
        // 只消费可选所有者公开的配置读取器；绝不改写其配置口袋。
        const { memoryConfigOf } = await import('@topos/plugin-memory');
        if (memoryConfigOf(config) !== undefined) {
          fail(
            'RESOURCE_ISOLATION_UNAVAILABLE',
            '独立记忆尚未接入，请停用记忆能力后再运行伙伴对话。',
          );
        }
      } catch (error) {
        if ((error as { code?: string }).code !== 'ERR_MODULE_NOT_FOUND') {
          throw error;
        }
      }
    }
    return { config, close() {} };
  },
});
