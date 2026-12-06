/**
 * **假的执行方权限申请端口**（`ProviderPermissionPort`）：记下每次申请，由用例逐条结算；撤回信号
 * 中止时按平台契约以 `cancelled` 结算（`@topos/plugin-node-api` `askPermission` 的说明）。
 */
import type { PluginPermissionAnswer } from '@topos/plugin-node-api';

import type { ProviderPermissionPort, ProviderPermissionRequest } from '@/ports.js';

export interface FakeAsk {
  readonly request: ProviderPermissionRequest;
  readonly signal: AbortSignal;
  /** `scope` 缺省即单次；`session` 模拟用户选了「本次任务期间」。 */
  settle(
    decision: PluginPermissionAnswer['decision'],
    scope?: PluginPermissionAnswer['scope'],
  ): void;
}

export interface FakePermissionPort extends ProviderPermissionPort {
  readonly asks: FakeAsk[];
  /** `recordExecution` 收到的回报，按到达顺序。 */
  readonly executions: Parameters<PluginPermissionAnswer['recordExecution']>[0][];
  owner: boolean;
  /** 设了就让每次申请都以它失败（端口失效、归属已失等）。 */
  failure: Error | undefined;
}

export function fakePermissionPort(): FakePermissionPort {
  const port: FakePermissionPort = {
    asks: [],
    executions: [],
    owner: true,
    failure: undefined,
    owned: () => port.owner,
    ask(request, signal) {
      if (port.failure !== undefined) {
        return Promise.reject(port.failure);
      }
      return new Promise((resolve) => {
        let settled = false;
        const settle = (
          decision: PluginPermissionAnswer['decision'],
          scope?: PluginPermissionAnswer['scope'],
        ): void => {
          if (settled) {
            return;
          }
          settled = true;
          resolve({
            decision,
            ...(scope === undefined ? {} : { scope }),
            cause: decision === 'cancelled' ? 'aborted' : 'answered',
            modelText: `model-${decision}`,
            input: request.input,
            async recordExecution(result) {
              port.executions.push(result);
              return 'recorded';
            },
          });
        };
        signal.addEventListener('abort', () => settle('cancelled'), { once: true });
        port.asks.push({ request, signal, settle });
      });
    },
  };
  return port;
}
