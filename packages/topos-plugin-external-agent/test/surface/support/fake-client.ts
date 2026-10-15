/**
 * 用例替身：一份平台客户端（`@topos/plugin-ui-api` 的 `PluginSurfaceClient` 形状）。平台能力与本插件
 * control 各给一张表；实时卡实例可以手动推；上报与调用都记下来供断言。
 */
import { vi } from 'vitest';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

type Handler = (params: Readonly<Record<string, unknown>>) => unknown;

export function fakeClient(options: {
  readonly platform?: Readonly<Record<string, Handler>>;
  readonly controls?: Readonly<Record<string, Handler>>;
}) {
  let push: ((instances: readonly { key: string; payload: unknown }[]) => void) | undefined;
  const client = {
    call: vi.fn(async (capability: string, params: Readonly<Record<string, unknown>> = {}) => {
      const handler = options.platform?.[capability];
      if (handler === undefined) {
        throw new Error(`平台能力未提供：${capability}`);
      }
      return handler(params);
    }),
    callControl: vi.fn(async (method: string, params: Readonly<Record<string, unknown>> = {}) => {
      const handler = options.controls?.[method];
      if (handler === undefined) {
        throw new Error(`本插件 control 未提供：${method}`);
      }
      return handler(params);
    }),
    subscribe: vi.fn(() => () => undefined),
    report: vi.fn(async () => undefined),
    onInstances: vi.fn(
      (listener: (instances: readonly { key: string; payload: unknown }[]) => void) => {
        push = listener;
        return () => {
          push = undefined;
        };
      },
    ),
    close: vi.fn(),
  };
  return {
    client: client as unknown as PluginSurfaceClient & typeof client,
    pushInstances: (instances: readonly { key: string; payload: unknown }[]) => push?.(instances),
  };
}
