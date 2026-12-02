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
        const { memoryConfigOf, MEMORY_INSTANCE_CONFIG_KEY } = await import('@topos/plugin-memory');
        const scope = config.extensions?.[MEMORY_INSTANCE_CONFIG_KEY] as
          { kind?: string; owner?: string; instanceId?: string } | undefined;
        if (
          memoryConfigOf(config) !== undefined &&
          (scope?.kind !== 'instance' ||
            scope.owner !== '@topos/plugin-companions' ||
            scope.instanceId !== link.companionId)
        ) {
          fail(
            'RESOURCE_ISOLATION_UNAVAILABLE',
            '独立记忆范围无法确认，请重新打开伙伴对话后重试。',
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
