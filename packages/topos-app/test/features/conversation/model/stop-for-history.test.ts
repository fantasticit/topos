import { expect, it, vi } from 'vitest';
import { stopForHistory } from '@/features/conversation/model/stop-for-history.js';
import type { AgentEnvelope } from '@/platform/host/contracts/client-envelope.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
function fixture() {
  let listener: (event: AgentEnvelope) => void = () => {};
  const unsubscribe = vi.fn();
  const call = vi.fn(async () => ({ ok: true }));
  const bridge = {
    call,
    subscribe: (next: (event: AgentEnvelope) => void) => {
      listener = next;
      return unsubscribe;
    },
    close: () => {},
    attach: () => {},
    closed: new Promise<void>(() => {}),
  } satisfies HostBridge;
  return { bridge, call, unsubscribe, emit: (event: AgentEnvelope) => listener(event) };
}
it('停止回执不作为终态，忽略其他任务状态并等待本任务权威收场', async () => {
  const f = fixture();
  let complete = false;
  const done = stopForHistory(f.bridge, 's', new AbortController().signal).then(() => {
    complete = true;
  });
  await Promise.resolve();
  f.emit({ type: 'status', sessionId: 'other', phase: 'idle' });
  await Promise.resolve();
  expect(complete).toBe(false);
  f.emit({ type: 'status', sessionId: 's', phase: 'idle' });
  await done;
  expect(f.call).toHaveBeenCalledWith('session.interrupt', { sessionId: 's' });
  expect(f.unsubscribe).toHaveBeenCalledTimes(1);
});
it('取消等待后退订，不提交历史修改', async () => {
  const f = fixture();
  const controller = new AbortController();
  const done = stopForHistory(f.bridge, 's', controller.signal);
  controller.abort();
  await expect(done).rejects.toMatchObject({ name: 'AbortError' });
  expect(f.call.mock.calls).toHaveLength(1);
  expect(f.unsubscribe).toHaveBeenCalledTimes(1);
});

it('连接关闭后结束等待并退订，不将停止回执当成可编辑终态', async () => {
  const f = fixture();
  let disconnect = () => {};
  f.bridge.closed = new Promise<void>((resolve) => {
    disconnect = resolve;
  });
  const done = stopForHistory(f.bridge, 's', new AbortController().signal);
  disconnect();
  await expect(done).rejects.toBeInstanceOf(Error);
  expect(f.unsubscribe).toHaveBeenCalledTimes(1);
});
