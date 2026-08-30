import { expect, it, vi } from 'vitest';
import { createUiConfiguration } from '@/ui-configuration.js';
import { parseClientEnvelope, type AgentEnvelope } from '@/live-state.js';
import type { HostBridge } from '@/host-bridge.js';

it('配置通知只暴露声明命名空间，忽略值并随订阅释放', () => {
  let receive: ((event: AgentEnvelope) => void) | undefined;
  const off = vi.fn();
  const bridge = {
    subscribe(listener: (event: AgentEnvelope) => void) {
      receive = listener;
      return off;
    },
  } as unknown as HostBridge;
  const service = createUiConfiguration(bridge, ['fixture']);
  const listener = vi.fn();
  expect(() => service.subscribe('other', listener)).toThrow();
  const dispose = service.subscribe('fixture', listener);
  const frame = parseClientEnvelope({
    type: 'configuration',
    namespace: 'fixture',
    credentials: 'discard',
  });
  expect(frame).toEqual({ type: 'configuration', namespace: 'fixture' });
  receive?.(frame!);
  expect(listener).toHaveBeenCalledWith();
  dispose();
  expect(off).toHaveBeenCalledOnce();
});
