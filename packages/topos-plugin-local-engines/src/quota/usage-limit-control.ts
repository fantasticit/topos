/**
 * 输入框恢复行读「这款引擎上一轮撞了账号用量上限」（切片 C4-1）。
 *
 * 登记在用户运行时里（`usage-limits.ts`），所以挂在用户作用域、经运行时门面读；答 `{ limit }`，
 * 没有登记即 `null`。
 */
import { controlContribution, type PluginDataScopeHandle } from '@topos/plugin-node-api';

import { externalEngineOf } from '../engine/engines.js';
import type { UsageLimit } from './usage-limits.js';

export const USAGE_LIMIT_METHOD = 'local-engines.usage-limit';

export interface UsageLimitRuntime {
  readUsageLimit(engineId: string): UsageLimit | undefined;
}

export function createUsageLimitControl(
  runtimeForScope: (scope: PluginDataScopeHandle) => UsageLimitRuntime | undefined,
) {
  return controlContribution(
    [USAGE_LIMIT_METHOD],
    // 拒绝也走 Promise：与别的 control 一样，调用方只需处理一种失败形态。
    (context, _method, params) =>
      Promise.resolve().then(() => {
        const engine =
          typeof params.engineId === 'string' ? externalEngineOf(params.engineId) : undefined;
        if (engine === undefined) {
          throw new Error('不支持的外部 Agent 引擎。');
        }
        const scope = context.userScope;
        if (scope === undefined) {
          throw new Error('外部 Agent 用量上限读取缺少用户作用域。');
        }
        scope.assertActive();
        return { limit: runtimeForScope(scope)?.readUsageLimit(engine.id) ?? null };
      }),
    { dataScope: 'user' },
  );
}
