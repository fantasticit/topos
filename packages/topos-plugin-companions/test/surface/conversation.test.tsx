// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { ConversationView } from '@/surface/ConversationView.js';
import { createPort } from '@/surface/port.js';
import { createCompanionControl } from '@/control.js';
import { fixture } from '@/../test/fixture.js';
import type { Companion, Conversation } from '@/types.js';
Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: () => ({
    matches: false,
    addListener: () => undefined,
    removeListener: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }),
});
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);
afterEach(cleanup);
async function setup(kind: 'main' | 'direct') {
  const f = fixture();
  const control = createCompanionControl();
  const call = (method: string, params: Record<string, unknown> = {}) =>
    control.handle(f.context, method, params);
  const first = (await call('companions.create', {
    requestId: 'first',
    name: '核对助理',
    definitionId: 'role',
  })) as Companion;
  const second = (await call('companions.create', {
    requestId: 'second',
    name: '资料助理',
    definitionId: 'role',
  })) as Companion;
  const chat =
    kind === 'main'
      ? await call('conversations.get', { id: first.conversationId })
      : await call('conversations.create', {
          requestId: 'direct',
          kind: 'direct',
          participantIds: [first.id, second.id],
        });
  let fail = false;
  const callControl = vi.fn(
    async (method: string, params: Readonly<Record<string, unknown>> = {}) => {
      if (fail && (method === 'conversations.send' || method === 'handoff.accept')) {
        fail = false;
        throw new Error('disconnected');
      }
      return call(method, params as Record<string, unknown>);
    },
  );
  const port = createPort({ call: vi.fn(async () => ({ items: [] })), callControl }, 'w1');
  return {
    port,
    callControl,
    first,
    second,
    chat: chat as Conversation,
    call,
    failOnce: () => {
      fail = true;
    },
  };
}
describe('产品对话真实控制接线', () => {
  it('失败保留输入，同一次重试使用相同幂等键，成功后消息进入真实存储', async () => {
    const f = await setup('main');
    f.failOnce();
    const view = render(
      <ConversationView port={f.port} conversation={f.chat} companions={[f.first, f.second]} />,
    );
    const input = view.getByRole('textbox', { name: '消息内容' }) as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: '核对这份交付记录' } });
    fireEvent.click(view.getByRole('button', { name: '发送消息' }));
    await waitFor(() =>
      expect(
        f.callControl.mock.calls.filter(([method]) => method === 'conversations.send'),
      ).toHaveLength(1),
    );
    await waitFor(() =>
      expect(view.getByRole('button', { name: '发送消息' }).hasAttribute('disabled')).toBe(false),
    );
    expect(input.value).toBe('核对这份交付记录');
    fireEvent.click(view.getByRole('button', { name: '发送消息' }));
    await waitFor(() => expect(input.value).toBe(''));
    const calls = f.callControl.mock.calls.filter(([method]) => method === 'conversations.send');
    expect(calls[0]?.[1]?.requestId).toBe(calls[1]?.[1]?.requestId);
    const result = (await f.call('conversations.get', { id: f.chat.id })) as {
      messages: unknown[];
    };
    expect(result.messages).toHaveLength(1);
  });
  it('监督私聊在确认之前不能发送，确认后只向一个伙伴转交', async () => {
    const f = await setup('direct');
    const view = render(
      <ConversationView port={f.port} conversation={f.chat} companions={[f.first, f.second]} />,
    );
    fireEvent.change(view.getByRole('textbox', { name: '消息内容' }), {
      target: { value: '请检查这一条依据' },
    });
    expect(view.getByRole('button', { name: '发送消息' }).hasAttribute('disabled')).toBe(true);
    fireEvent.click(view.getByRole('checkbox'));
    fireEvent.click(view.getByRole('button', { name: '发送消息' }));
    await waitFor(() =>
      expect(f.callControl.mock.calls.some(([method]) => method === 'handoff.accept')).toBe(true),
    );
    const params = f.callControl.mock.calls.find(([method]) => method === 'handoff.accept')?.[1];
    expect(params?.confirmTransfer).toBe(true);
    expect(f.chat.participantIds).toContain(params?.companionId);
    const result = (await f.call('conversations.get', { id: f.chat.id })) as {
      turns: { steps: unknown[] }[];
    };
    expect(result.turns[0]?.steps).toHaveLength(1);
  });
});
