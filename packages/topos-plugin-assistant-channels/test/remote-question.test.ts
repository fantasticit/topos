import type { AgentRequest } from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';

import { createRemoteQuestionForwarder } from '@/remote-question.js';
import { emptyState } from '@/store.js';
import type { Binding } from '@/types.js';

const binding: Binding = {
  id: 'binding',
  connectionId: 'connection',
  workspaceId: 'workspace',
  sessionId: 'shared-session',
  sender: 'member',
  conversation: 'conversation',
  group: false,
};
const request: AgentRequest = { type: 'input', prompt: '请选择范围' };

describe('远程提问转发', () => {
  it('共享会话只有执行自己的输入时才拥有提问，并清理发送期间已结束的通知', async () => {
    let receive!: (envelope: { type: string; sessionId?: string; phase?: string }) => void;
    let pending = true;
    const cancel = vi.fn(async () => undefined);
    const notify = Object.assign(
      vi.fn(async () => {
        pending = false;
      }),
      { cancel },
    );
    const state = emptyState();
    state.bindings.push(binding);
    state.connections.push({
      id: binding.connectionId,
      provider: 'fixture',
      name: '测试通道',
      revision: 1,
      workspaceId: binding.workspaceId,
      targetSessionId: binding.sessionId,
      receive: true,
      send: true,
      allowedSenders: [],
      allowedGroups: [],
      sandboxMode: 'read-only',
      health: 'ready',
    });
    let activeInputId: string | undefined = undefined;
    const progress = { stop: vi.fn(), pause: vi.fn(), resume: vi.fn() };
    const forwarder = createRemoteQuestionForwarder({
      routing: { read: async () => state },
      activeProgress: new Map([[binding.sessionId, progress]]),
      notify,
      port: {
        listPending: () => (pending ? [{ id: 'question', request }] : []),
        hasPending: () => pending,
        activeInputId: () => activeInputId,
        subscribe: (listener) => {
          receive = listener;
        },
      },
    });

    forwarder.remember(binding, 'remote-input', true);
    expect(forwarder.owns(binding)).toBe(false);
    receive({ type: 'status', sessionId: binding.sessionId, phase: 'needs-input' });
    await vi.waitFor(() => expect(progress.pause).toHaveBeenCalledOnce());
    expect(notify).not.toHaveBeenCalled();

    activeInputId = 'remote-input';
    expect(forwarder.owns(binding)).toBe(true);
    forwarder.forward(binding.sessionId);
    await vi.waitFor(() =>
      expect(notify).toHaveBeenCalledWith(
        binding,
        expect.stringContaining('请选择范围'),
        'request:question',
      ),
    );
    await vi.waitFor(() => expect(cancel).toHaveBeenCalledWith(binding, 'request:question'));
  });
});
