import type { SessionContext, SessionEvent } from '@topos/core';
import { expect, it, vi } from 'vitest';
import { createExternalManager } from '@/task-manager.js';
import { conversationMessaging } from '@/conversation-messaging.js';
import { readExternalConfig } from '@/config.js';
import type { MessageToolHandler } from '@/message-tools.js';
import type { ProviderTurn } from '@/ports.js';
import { managerFixture } from '@test/manager-fixture.js';

it('Antigravity 未验证消息工具接入，不创建无法注入的桥接服务', async () => {
  const fixture = managerFixture();
  const manager = createExternalManager(fixture.options);
  const factory = vi.fn(async () => ({
    url: 'http://127.0.0.1:3000/mcp',
    token: 'test',
    async close() {},
  }));
  const messaging = conversationMessaging(manager, {
    factory,
    async openSession() {
      throw new Error('不应读取会话');
    },
  });
  try {
    const profile = (await readExternalConfig(fixture.docs)).profiles.find(
      (item) => item.provider === 'antigravity',
    )!;
    const task = await manager.dispatch(
      { ...fixture.request, profile, delivery: 'conversation' },
      async () => true,
    );
    expect(
      await messaging.open(task, task.queue[0]!, new AbortController().signal),
    ).toBeUndefined();
    expect(factory).not.toHaveBeenCalled();
  } finally {
    await manager.dispose();
  }
});

it.each(['claude', 'antigravity'] as const)(
  '发现 %s 后只在源轮次结算后交接，重试不重复',
  async (recipient) => {
    const fixture = managerFixture();
    const messages: SessionEvent[] = [];
    let handler!: MessageToolHandler;
    const calls: string[] = [];
    const adapter = {
      async run(turn: ProviderTurn) {
        calls.push(turn.profile.id);
        await turn.emit({ kind: 'session', sessionId: `${turn.profile.id}-session` });
        if (turn.profile.id === 'codex') {
          const args = { requestId: 'post-1', text: '公开结论' };
          const first = await handler('agent_post_message', args);
          expect(await handler('agent_post_message', args)).toEqual(first);
          const directory = (await handler('agent_list_participants', {})) as {
            participants: { id: string; authorization: string; canReceive: boolean }[];
          };
          const target = directory.participants.find((one) => one.id === recipient)!;
          expect(target).toMatchObject({ authorization: 'authorized', canReceive: true });
          expect(turn.prompt).toContain('agent_list_participants');
          const input = fixture.events.find(
            (event) => event.kind === 'input' && event.text === turn.prompt,
          );
          expect(input).toBeDefined();
          const handoff = { requestId: 'handoff-1', targets: [target.id], text: '复核结论' };
          const accepted = await handler('agent_handoff', handoff);
          expect(await handler('agent_handoff', handoff)).toEqual(accepted);
          await expect(
            handler('agent_handoff', { ...handoff, requestId: 'second-handoff' }),
          ).rejects.toThrow();
          expect(calls).toEqual([recipient, 'codex']);
        }
        await turn.emit({ kind: 'text', text: '已完成' });
        return { status: 'completed' as const, sessionId: `${turn.profile.id}-session` };
      },
    };
    const manager = createExternalManager({
      ...fixture.options,
      adapters: { codex: adapter, claude: adapter, gemini: adapter, antigravity: adapter },
      openBridge: (task, instruction, signal) => messaging.open(task, instruction, signal),
      afterInstruction: (task, instruction) => messaging.drain(task, instruction),
    });
    const messaging = conversationMessaging(manager, {
      async factory(next) {
        handler = next;
        return { url: 'http://127.0.0.1:3000/mcp', token: 'test', async close() {} };
      },
      async openSession() {
        return {
          log: {
            async records() {
              return messages.map((value, seq) => ({ value, seq }));
            },
            async append(events: readonly SessionEvent[]) {
              const from = messages.length;
              messages.push(...events);
              return { from, to: messages.length - 1 };
            },
          },
        } as unknown as SessionContext;
      },
    });
    fixture.connect(manager.executor);
    try {
      const profile = (await readExternalConfig(fixture.docs)).profiles.find(
        (one) => one.id === recipient,
      )!;
      const target = await manager.dispatch(
        { ...fixture.request, profile, sessionId: 'claude-session', delivery: 'conversation' },
        async () => true,
      );
      await manager.wait(target.id, 'owner');
      const source = await manager.dispatch(
        { ...fixture.request, delivery: 'conversation' },
        async () => true,
      );
      await manager.wait(source.id, 'owner');
      await manager.wait(target.id, 'owner');
      expect(calls).toEqual([recipient, 'codex', recipient]);
      expect(messages).toHaveLength(1);
      expect((await manager.repository.get(source.id)).handoffs).toHaveLength(1);
      await expect(
        handler('agent_post_message', { requestId: 'late', text: '不得发布' }),
      ).rejects.toThrow();
    } finally {
      await manager.dispose();
    }
  },
);

it('桥接关闭等待正在处理的请求，关闭后的交接不能晚写入队列', async () => {
  const fixture = managerFixture();
  const manager = createExternalManager(fixture.options);
  const initial = await manager.dispatch(
    { ...fixture.request, delivery: 'conversation' },
    async () => true,
  );
  const instruction = initial.queue[0]!;
  const task = await manager.repository.patch(initial.id, {
    status: 'running',
    current: instruction,
  });
  let handler!: MessageToolHandler;
  const messaging = conversationMessaging(manager, {
    async factory(next) {
      handler = next;
      return { url: 'http://127.0.0.1:3000/mcp', token: 'test', async close() {} };
    },
    async openSession() {
      throw new Error('此用例不读会话');
    },
  });
  const bridge = await messaging.open(task, instruction, new AbortController().signal);
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let entered = false;
  const read = vi.spyOn(manager.repository, 'list').mockImplementationOnce(async () => {
    entered = true;
    await held;
    return [];
  });
  const request = handler('agent_handoff', {
    requestId: 'late',
    targets: ['claude'],
    text: '不得执行',
  });
  const rejected = expect(request).rejects.toThrow();
  await expect.poll(() => entered).toBe(true);
  const closing = bridge!.close();
  release();
  await rejected;
  await closing;
  expect((await manager.repository.get(task.id)).handoffs).toBeUndefined();
  read.mockRestore();
  await manager.dispose();
});
