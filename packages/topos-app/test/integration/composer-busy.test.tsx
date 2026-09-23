/**
 * 弹出提问卡时圆钮仍然是「在跑」。
 *
 * `needs-input` 的语义是**还在跑、但在等你**：宿主把这次运行挂在 `parkInput` 上，
 * 预算没释放、排队的下一句也没派出去。此前这一刻圆钮整个消失（待答那一支根本
 * 不渲染它），于是"等你回话"和"任务结束"在屏幕上完全同形。
 */
import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';
import { AppComposer } from '@/features/conversation/ui/composer/AppComposer.js';
import { type PendingRequest } from '@/platform/host/contracts/pending-request.js';

afterEach(cleanup);

const question: PendingRequest = {
  id: 'q1',
  request: { type: 'input', prompt: '要用哪个目录？' },
};

function sendButton(): HTMLButtonElement | null {
  return document.querySelector('[data-composer-send]');
}

describe('待答时的圆钮', () => {
  it('关闭桌宠后输入框不再挂载桌宠', () => {
    render(
      <AppComposer
        workspaceId="w"
        sandboxMode="workspace-write"
        placement="transcript"
        dispatch={() => undefined}
        petVisible={false}
      />,
    );
    expect(document.querySelector('[data-desktop-pet]')).toBeNull();
  });

  it('提问卡摆出来了，圆钮仍是停止钮而不是发送钮', () => {
    render(
      <AppComposer
        workspaceId="w"
        sandboxMode="workspace-write"
        placement="transcript"
        dispatch={() => undefined}
        busy
        pending={question}
        onAnswer={() => undefined}
      />,
    );
    expect([
      sendButton()?.getAttribute('data-composer-send'),
      sendButton()?.getAttribute('aria-busy'),
      sendButton()?.disabled,
    ]).toEqual(['stop', 'true', false]);
  });

  it('待答时按圆钮走的是中断，不是发送', async () => {
    const user = userEvent.setup();
    const stopped: number[] = [];
    const sent: unknown[] = [];
    render(
      <AppComposer
        workspaceId="w"
        sandboxMode="workspace-write"
        placement="transcript"
        dispatch={() => undefined}
        busy
        pending={question}
        onAnswer={() => undefined}
        onStop={() => stopped.push(1)}
        onSend={(payload) => sent.push(payload)}
      />,
    );
    await user.click(sendButton()!);
    expect([stopped.length, sent.length]).toEqual([1, 0]);
  });

  it('这一轮真收了场，待答那一摆不再摆圆钮', () => {
    // 待答那一支没有编辑器，所以「不在跑」时圆钮既没得停也没得发——摆一个
    // 点了没反应的钮，比不摆更糟。
    render(
      <AppComposer
        workspaceId="w"
        sandboxMode="workspace-write"
        placement="transcript"
        dispatch={() => undefined}
        pending={question}
        onAnswer={() => undefined}
      />,
    );
    expect([sendButton(), document.querySelector('[data-composer-answer]')?.tagName]).toEqual([
      null,
      'DIV',
    ]);
  });

  it('会话进 needs-input 后整条链路仍把圆钮摆成停止钮', () => {
    render(
      <App
        initial={{
          ...initialState(),
          workspaceId: 'w1',
          currentSessionId: 's1',
          route: 'transcript',
          sessions: [
            {
              sessionId: 's1',
              workspaceId: 'w1',
              phase: 'needs-input',
              pendingRequests: [question],
            },
          ],
        }}
      />,
    );
    expect(sendButton()?.getAttribute('data-composer-send')).toBe('stop');
  });
});
