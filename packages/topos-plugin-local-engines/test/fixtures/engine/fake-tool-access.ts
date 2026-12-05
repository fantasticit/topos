/**
 * **平台会话工具访问的替身**（`PluginSessionToolAccess`）：记下每次调用，由用例逐条结算；调用方的
 * 取消信号中止时按平台契约以 `cancelled` 结算（`research/session-tools-interface.md`「行为约定」）。
 */
import type {
  PluginSessionToolAccess,
  PluginSessionToolAccessOptions,
  PluginSessionToolDescriptor,
  PluginSessionToolOutcome,
} from '@topos/plugin-node-api';

export interface FakeToolCall {
  readonly name: string;
  readonly input: unknown;
  readonly callId: string;
  readonly signal: AbortSignal;
  settle(status: PluginSessionToolOutcome['status'], output?: string): void;
}

export interface FakeToolAccess extends PluginSessionToolAccess {
  readonly calls: FakeToolCall[];
  /** 调用方取消时不结算：模拟一件不认取消信号、迟迟不返回的工具。 */
  ignoreCancel: boolean;
}

/** 平台给各结局的说明；用例只比较它是否原样到达，不关心措辞。 */
export function platformText(status: PluginSessionToolOutcome['status']): string {
  return `platform-${status}`;
}

export function fakeToolAccess(
  descriptors: readonly PluginSessionToolDescriptor[],
): FakeToolAccess {
  const access: FakeToolAccess = {
    calls: [],
    ignoreCancel: false,
    list: async () => descriptors,
    call(name, input, { callId, signal }) {
      return new Promise((resolve) => {
        const settle = (status: PluginSessionToolOutcome['status'], output?: string): void =>
          resolve({
            status,
            result: { ok: status === 'ok', output: output ?? platformText(status) },
          });
        signal.addEventListener(
          'abort',
          () => {
            if (!access.ignoreCancel) {
              settle('cancelled');
            }
          },
          { once: true },
        );
        access.calls.push({ name, input, callId, signal, settle });
      });
    },
  };
  return access;
}

/** 会话控制端口上 `tools()` 的替身：记下每次取端口的参数，交回同一份访问替身。 */
export function fakeToolsEntry(access: PluginSessionToolAccess) {
  const requests: {
    readonly session: { readonly sessionId: string; readonly workspaceId: string };
    readonly options: PluginSessionToolAccessOptions;
  }[] = [];
  return {
    requests,
    tools(
      session: { readonly sessionId: string; readonly workspaceId: string },
      options: PluginSessionToolAccessOptions,
    ): PluginSessionToolAccess {
      requests.push({ session, options });
      return access;
    },
  };
}
