import { expect, it } from 'vitest';
import { createRemoteAnswer } from '@/connectors/remote-interaction.js';
import { openWorkspace, withHost } from '@/../test/support.js';

it('微信新问题只取消旧确认，保留共享会话中的本地排队输入', async () => {
  await withHost(async (host) => {
    await openWorkspace(host);
    const binding = {
      id: 'b1',
      connectionId: 'c1',
      workspaceId: 'w1',
      sessionId: 'assistant-shared',
      sender: 'u1',
      conversation: 'u1',
      group: false,
    };
    await host.createSession(binding.sessionId, binding.workspaceId);
    const local = {
      id: 'local-queued',
      inputId: 'local-input',
      at: 1,
      text: '本地后续任务',
      sandboxMode: 'read-only' as const,
    };
    host.sessions.enqueue(binding.sessionId, local);
    const pending = host.requests.parkInput(binding.sessionId, 'old-question', {
      type: 'input',
      prompt: '确认发送？',
      choices: [{ id: 'send', label: '发送' }],
      allowCustom: false,
    });
    const answer = createRemoteAnswer({
      host,
      notify: async () => undefined,
      activeProgress: new Map(),
      runs: new Map(),
      owns: () => true,
      messageContent: async (_host, _binding, item) => item.message.text,
      questionText: () => '',
    });
    const outcome = await answer(
      {
        id: 'c1',
        name: '微信',
        provider: 'weixin',
        revision: 1,
        workspaceId: 'w1',
        receive: true,
        send: true,
        allowedSenders: ['u1'],
        allowedGroups: [],
        sandboxMode: 'read-only',
        health: 'ready',
      },
      binding,
      {
        id: 'new-question',
        connectionId: 'c1',
        bindingId: 'b1',
        purpose: 'answer',
        answerRequestId: 'old-question',
        state: 'pending',
        message: { id: 'm1', text: '现在几点', sender: 'u1', conversation: 'u1', group: false },
      },
    );
    expect(outcome).toBe('task');
    await expect(pending).resolves.toMatchObject({ outcome: 'cancelled' });
    expect(host.sessions.get(binding.sessionId)?.inputQueue).toEqual([local]);
  });
});
