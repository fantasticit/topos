import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { TurnFooters } from '@/surface/entries/turn.js';
afterEach(cleanup);
it('脚注读取失败显示恢复操作，重试重新请求所属会话任务', async () => {
  const callControl = vi.fn(async () => {
    throw new Error('测试读取失败');
  });
  const client = {
    call: vi.fn(async () => ({ workspace: { id: 'w1' } })),
    callControl,
    onInstances: (cb: (value: unknown[]) => void) => {
      cb([{ key: 'k1', payload: { sessionId: 's1', taskId: 't1', instructionId: 'i1' } }]);
      return () => {};
    },
    subscribe: () => () => {},
    report: vi.fn(async () => {}),
  };
  const view = render(
    <TurnFooters client={client as never} root={document.createElement('div')} />,
  );
  await waitFor(() => expect(callControl.mock.calls.length).toBeGreaterThan(0));
  await act(async () => {});
  const retry = view.container.querySelector('[data-turn-footer-retry]');
  expect(retry).not.toBeNull();
  const before = callControl.mock.calls.length;
  fireEvent.click(retry!);
  await waitFor(() => expect(callControl.mock.calls.length).toBeGreaterThan(before));
});

it('转录承载器无全局工作区时，脚注使用事件记录的任务作用域', async () => {
  const callControl = vi.fn(async () => {
    throw new Error('测试读取失败');
  });
  const client = {
    call: vi.fn(async () => {
      throw new Error('无全局工作区');
    }),
    callControl,
    onInstances: (cb: (value: unknown[]) => void) => {
      cb([
        {
          key: 'k1',
          payload: { sessionId: 's1', workspaceId: 'w1', taskId: 't1', instructionId: 'i1' },
        },
      ]);
      return () => {};
    },
    subscribe: () => () => {},
    report: vi.fn(async () => {}),
  };
  render(<TurnFooters client={client as never} root={document.createElement('div')} />);
  await waitFor(() =>
    expect(callControl).toHaveBeenCalledWith('external-agent.inspect', {
      workspaceId: 'w1',
      sessionId: 's1',
      taskId: 't1',
    }),
  );
});

it('执行事件产生的脚注携带任务作用域并声明为非过程内容', async () => {
  const { externalTurnFooterEvent } = await import('@/conversation-message.js');
  const event = externalTurnFooterEvent(
    { id: 't1', ownerSessionId: 's1', workspaceId: 'w1' },
    'i1',
  );
  expect(event).toMatchObject({
    payload: {
      display: {
        placement: 'footer',
        instance: {
          payload: { workspaceId: 'w1', sessionId: 's1', taskId: 't1', instructionId: 'i1' },
        },
      },
    },
  });
});
