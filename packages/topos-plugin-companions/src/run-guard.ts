import { runContribution } from '@topos/plugin-node-api';
import { assertCompanionMemoryIsolated } from './memory-isolation.js';
import { companionStore } from './store.js';
import { active, companionOf } from './validation.js';

/**
 * 真实会话入口同样守住隔离，不能绕过控制面从普通输入入口继承共享记忆。核对经平台按本插件
 * 签发的插件间调用端口、走记忆插件公开的 control 完成（见 `memory-isolation.ts`）。
 */
export const companionRunGuard = runContribution({
  materialize: () => ({}),
  async attach({ run, config, peers }) {
    const workspace = run.session.workspace;
    const state = await companionStore(
      workspace.process.docs,
      workspace.userId,
      workspace.workspaceId,
    ).read();
    const sessionId = run.session.log.sessionId;
    const link = state.links.find((one) => one.sessionId === sessionId);
    if (link !== undefined) {
      active(companionOf(state, link.companionId));
      await assertCompanionMemoryIsolated(
        peers,
        { workspaceId: workspace.workspaceId, sessionId, companionId: link.companionId },
        run.signal,
      );
    }
    return { config, close() {} };
  },
});
