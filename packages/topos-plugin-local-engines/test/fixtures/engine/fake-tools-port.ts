/**
 * **轮次工具端口的替身**（`ProviderToolsPort`，适配器用例用）：记下每次调用，缺省当场给一条成功
 * 结果；用例可换成自己的应答（例如迟迟不结算，观察取消信号）。平台那一层的替身在
 * `fake-tool-access.ts`。
 */
import type { ProviderToolDescriptor, ProviderToolResult, ProviderToolsPort } from '@/ports.js';

export interface FakePortCall {
  readonly name: string;
  readonly input: unknown;
  readonly callId: string;
  readonly signal: AbortSignal;
}

export interface FakeToolsPort extends ProviderToolsPort {
  readonly calls: FakePortCall[];
}

/** 结果正文只用来比较是否原样到达，不关心措辞。 */
export function portText(call: FakePortCall): string {
  return `port-result:${call.name}:${call.callId}`;
}

export function fakeToolsPort(
  descriptors:
    readonly ProviderToolDescriptor[] | (() => Promise<readonly ProviderToolDescriptor[]>),
  answer: (call: FakePortCall) => ProviderToolResult | Promise<ProviderToolResult> = (call) => ({
    content: [{ type: 'text', text: portText(call) }],
    isError: false,
  }),
): FakeToolsPort {
  const calls: FakePortCall[] = [];
  return {
    calls,
    descriptors: async () => (typeof descriptors === 'function' ? descriptors() : descriptors),
    async invoke(name, input, { callId, signal }) {
      const call = { name, input, callId, signal };
      calls.push(call);
      return answer(call);
    },
  };
}
