/**
 * 宿主 `session.engines.quota` 调来的额度方法（清单 `sessionEngines[].quota`，协议 1.14）。
 *
 * 额度要看用户运行时里的活动会话（有就在它的 Query 上读），所以挂在用户作用域，经运行时门面读；
 * 答复是宿主要的 `{ quotas }`，每条由宿主再盖拥有者与引擎标识。
 */
import type { PluginSourceQuotaSnapshot } from '@topos/plugin-contract';
import { controlContribution, type PluginDataScopeHandle } from '@topos/plugin-node-api';

import { EXTERNAL_ENGINES } from '../engine/engines.js';

export const EXTERNAL_ENGINE_QUOTA_METHODS: readonly string[] = Object.freeze(
  EXTERNAL_ENGINES.flatMap((engine) => (engine.quota === undefined ? [] : [engine.quota])),
);

export interface EngineQuotaRuntime {
  readEngineQuota(engineId: string): Promise<readonly PluginSourceQuotaSnapshot[]>;
}

export function createExternalEngineQuotaControl(
  runtimeForScope: (scope: PluginDataScopeHandle) => EngineQuotaRuntime | undefined,
) {
  return controlContribution(
    EXTERNAL_ENGINE_QUOTA_METHODS,
    async (context, method, params) => {
      const engine = EXTERNAL_ENGINES.find((one) => one.quota === method);
      // 宿主入参 `{ workspaceId?, engineId }`：给了引擎标识就必须与方法所属引擎一致。
      if (
        engine === undefined ||
        (params.engineId !== undefined && params.engineId !== engine.id)
      ) {
        throw new Error(`不支持的外部 Agent 控制方法：${method}`);
      }
      const scope = context.userScope;
      if (scope === undefined) {
        throw new Error('外部 Agent 额度读取缺少用户作用域。');
      }
      scope.assertActive();
      const runtime = runtimeForScope(scope);
      if (runtime === undefined) {
        throw new Error('外部 Agent 任务运行时当前不可用。');
      }
      return { quotas: await runtime.readEngineQuota(engine.id) };
    },
    { dataScope: 'user' },
  );
}
