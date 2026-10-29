import type { LiveAction } from '../composition/live-state.js';
import { bootstrapHost } from '../composition/host-commands.js';
import type { HostBridge } from '../../platform/host/host-bridge.js';

/** 首轮读取的单次请求卡住时，关闭旧通道交给连接监督循环重新建立。 */
export async function bootstrapConnectedBridge(
  bridge: HostBridge,
  dispatch: (action: LiveAction) => void,
  timeoutMs = 30_000,
): Promise<void> {
  let failure: unknown;
  let expired = false;
  const dropped = bridge.closed.then(() => {
    if (expired) {
      return;
    }
    expired = true;
    failure = new Error('与后台服务的连接已断开，应用正在重新连接。');
  });
  const close = (reason: unknown): void => {
    if (expired) {
      return;
    }
    expired = true;
    failure = reason;
    bridge.close();
  };
  const monitored = new Proxy(bridge, {
    get(target, property) {
      if (property === 'call') {
        return (method: string, params?: Record<string, unknown>): Promise<unknown> => {
          if (expired) {
            return Promise.reject(failure);
          }
          let timer: ReturnType<typeof setTimeout> | undefined;
          const timeout = new Promise<never>((_resolve, reject) => {
            timer = setTimeout(() => {
              const error = new Error('读取工作区与任务超时。应用正在重新连接后台服务。');
              close(error);
              reject(error);
            }, timeoutMs);
          });
          const disconnected = dropped.then(() => {
            throw failure;
          });
          return Promise.race([target.call(method, params), timeout, disconnected]).finally(() => {
            if (timer !== undefined) {
              clearTimeout(timer);
            }
          });
        };
      }
      const value: unknown = Reflect.get(target, property);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  await bootstrapHost(monitored, (action) => {
    if (!expired) {
      dispatch(action);
    }
  });
  if (expired) {
    throw failure;
  }
}
