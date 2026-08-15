/**
 * 输入卡：Enter 发送，Shift+Enter 换行；思考中发送钮是中止，不是再扔一句。
 */
import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/App.js';
import { initialState } from '@/app-state.js';

afterEach(cleanup);

describe('输入卡按键与发送钮', () => {
  it('Enter 发送，Shift+Enter 只换行不发送', async () => {
    const user = userEvent.setup();
    const sent: string[] = [];
    render(<App onSend={(payload) => sent.push(payload.text)} />);
    await typeComposer(user, 'hi');
    await user.keyboard('{Shift>}{Enter}{/Shift}');
    expect(sent).toEqual([]);
    await user.keyboard('there');
    await user.keyboard('{Enter}');
    expect(
      sent.some((text) => text.includes('hi') && text.includes('there') && text.includes('\n')),
    ).toBe(true);
  });

  it('思考中发送钮是停止，不是再提交', () => {
    render(
      <App
        initial={{
          ...initialState(),
          route: 'transcript',
          currentSessionId: 'a',
          sessions: [
            { sessionId: 'a', workspaceId: 'w', phase: 'running', pendingApprovalIds: [] },
          ],
        }}
      />,
    );
    expect(document.querySelector('[data-composer-send="stop"]')).not.toBeNull();
    expect(document.querySelector('[data-composer-send="send"]')).toBeNull();
  });
});

async function typeComposer(user: ReturnType<typeof userEvent.setup>, text: string): Promise<void> {
  const started = Date.now();
  let node: HTMLElement | null = null;
  while (Date.now() - started <= 5_000) {
    node = document.querySelector('[data-composer-input]') as HTMLElement | null;
    if (node !== null) {
      break;
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 10);
    });
  }
  if (node === null) {
    throw new Error('composer input missing');
  }
  node.focus();
  await user.keyboard(text);
}
