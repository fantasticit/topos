import { describe, expect, it, vi } from 'vitest';

import { waitForRemoteRun, type RemoteRunEnvelope } from '@/remote-run.js';
import type { Binding, InboxItem } from '@/types.js';

const binding: Binding = {
  id: 'binding',
  connectionId: 'connection',
  workspaceId: 'workspace',
  sessionId: 'session',
  sender: 'member',
  conversation: 'conversation',
  group: false,
};
const item: InboxItem = {
  id: 'input',
  connectionId: binding.connectionId,
  bindingId: binding.id,
  purpose: 'task',
  state: 'pending',
  message: {
    id: 'message',
    sender: binding.sender,
    conversation: binding.conversation,
    text: '执行任务',
    group: false,
  },
};

describe('远程运行等待', () => {
  it('提交新输入，等待目标会话结算，并清理进度与提问通知', async () => {
    let receive!: (envelope: RemoteRunEnvelope) => void;
    const unsubscribe = vi.fn();
    const submit = vi.fn(async () => undefined);
    const progress = { stop: vi.fn(), pause: vi.fn(), resume: vi.fn() };
    const activeProgress = new Map([[binding.sessionId, progress]]);
    const cancel = vi.fn(async () => undefined);
    const waiting = waitForRemoteRun({
      binding,
      item,
      run: { superseded: false },
      priorSeen: false,
      progress,
      activeProgress,
      notify: Object.assign(
        vi.fn(async () => undefined),
        { cancel },
      ),
      read: async () => ({
        seen: true,
        settled: true,
        text: '已完成',
        attachments: [{ locator: 'blob:result', mediaType: 'text/plain' }],
      }),
      inputText: async () => '模型输入',
      submit,
      subscribe: (listener) => {
        receive = listener;
        return unsubscribe;
      },
    });

    await vi.waitFor(() => expect(submit).toHaveBeenCalledWith('模型输入'));
    receive({ type: 'status', sessionId: binding.sessionId, phase: 'needs-input' });
    expect(progress.pause).toHaveBeenCalledOnce();
    receive({ type: 'status', sessionId: binding.sessionId, phase: 'idle' });

    await expect(waiting).resolves.toEqual({
      text: '已完成',
      attachments: [{ locator: 'blob:result', mediaType: 'text/plain' }],
    });
    expect(progress.stop).toHaveBeenCalledOnce();
    expect(activeProgress.has(binding.sessionId)).toBe(false);
    expect(cancel).toHaveBeenCalledWith(binding, 'request:');
    expect(unsubscribe).toHaveBeenCalledOnce();
  });

  it('被新任务替换后抑制旧任务回复且不重复提交已见输入', async () => {
    let receive!: (envelope: RemoteRunEnvelope) => void;
    const submit = vi.fn(async () => undefined);
    const waiting = waitForRemoteRun({
      binding,
      item,
      run: { superseded: true },
      priorSeen: true,
      progress: { stop: vi.fn(), pause: vi.fn(), resume: vi.fn() },
      activeProgress: new Map(),
      notify: vi.fn(async () => undefined),
      read: async () => ({ seen: true, settled: true, text: '旧结果', attachments: [] }),
      inputText: async () => '不应提交',
      submit,
      subscribe: (listener) => {
        receive = listener;
        return vi.fn();
      },
    });

    expect(submit).not.toHaveBeenCalled();
    receive({ type: 'status', sessionId: binding.sessionId, phase: 'error' });
    await expect(waiting).resolves.toEqual({ text: '', attachments: [], suppressReply: true });
  });
});
