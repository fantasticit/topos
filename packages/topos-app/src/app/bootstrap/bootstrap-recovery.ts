import type { LiveAction } from '../composition/live-state.js';
import { bootstrapHost } from '../composition/host-commands.js';
import type { HostBridge } from '../../platform/host/host-bridge.js';
import { RpcError } from '../../platform/host/rpc-client.js';
import { BRAND_NAME } from '../../shared/lib/brand.js';

const RECOVERY_ADVICE = `若仍无法载入，请在系统托盘或菜单栏选择「退出${BRAND_NAME}」，再重新打开应用。`;

class BootstrapConnectionError extends Error {
  override name = 'BootstrapConnectionError';
}

function disconnectedError(): BootstrapConnectionError {
  return new BootstrapConnectionError(
    `与后台服务的连接已中断。应用正在重新连接；${RECOVERY_ADVICE}`,
  );
}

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
    failure = disconnectedError();
    bridge.close();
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
              const error = new BootstrapConnectionError(
                `后台服务暂时未响应。应用正在重新连接；${RECOVERY_ADVICE}`,
              );
              close(error);
              reject(error);
            }, timeoutMs);
          });
          const disconnected = dropped.then(() => {
            throw failure;
          });
          const request = Promise.resolve()
            .then(() => {
              if (expired) {
                throw failure;
              }
              return target.call(method, params);
            })
            .catch((error: unknown) => {
              if (expired) {
                throw failure;
              }
              if (error instanceof RpcError) {
                throw error;
              }
              const connectionError = disconnectedError();
              close(connectionError);
              throw connectionError;
            });
          return Promise.race([request, timeout, disconnected]).finally(() => {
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
