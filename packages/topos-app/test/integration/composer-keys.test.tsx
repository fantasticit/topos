/**
 * 输入卡：**Enter 与 Cmd/Ctrl+Enter 可切换发送，另一种自动换行**；思考中发送钮是
 * 中止，不是再扔一句。Shift+Enter 在两种配置下都保持换行。
 */
import { cleanup, fireEvent, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';

afterEach(cleanup);

describe('输入卡按键与发送钮', () => {
  it('选择 Enter 发送后，普通 Enter 提交消息', async () => {
    const user = userEvent.setup();
    const sent: string[] = [];
    render(
      <App
        initial={{ ...initialState(), composerSendShortcut: 'enter' }}
        onSend={(payload) => sent.push(payload.text)}
      />,
    );
    await typeComposer(user, '直接发送');
    await user.keyboard('{Enter}');

    expect(sent).toEqual(['直接发送']);
  });

  it('选择 Enter 发送后，Ctrl+Enter 自动改为换行', async () => {
    const user = userEvent.setup();
    const sent: string[] = [];
    render(
      <App
        initial={{ ...initialState(), composerSendShortcut: 'enter' }}
        onSend={(payload) => sent.push(payload.text)}
      />,
    );
    await typeComposer(user, '第一行');
    await user.keyboard('{Control>}{Enter}{/Control}');
    expect(sent).toEqual([]);
    await user.keyboard('第二行');
    await user.keyboard('{Enter}');

    expect(sent.some((text) => text.includes('第一行\n第二行'))).toBe(true);
  });

  it('选择 Enter 发送后，输入法确认候选词不会提交消息', async () => {
    const user = userEvent.setup();
    const sent: string[] = [];
    render(
      <App
        initial={{ ...initialState(), composerSendShortcut: 'enter' }}
        onSend={(payload) => sent.push(payload.text)}
      />,
    );
    await typeComposer(user, '候选词');
    fireEvent.keyDown(document.querySelector('[data-composer-input]') as Element, {
      key: 'Enter',
      code: 'Enter',
      keyCode: 13,
      isComposing: true,
    });
    fireEvent.keyDown(document.querySelector('[data-composer-input]') as Element, {
      key: 'Enter',
      code: 'Enter',
      keyCode: 229,
      isComposing: false,
    });

    expect(sent).toEqual([]);
  });

  it('Enter 只换行，Cmd+Enter 才发送', async () => {
    const user = userEvent.setup();
    const sent: string[] = [];
    render(<App onSend={(payload) => sent.push(payload.text)} />);
    await typeComposer(user, 'hi');
    await user.keyboard('{Enter}');
    // 光按回车不许发出去——这一条是这次翻转的全部理由。
    expect(sent).toEqual([]);
    await user.keyboard('there');
    await user.keyboard('{Meta>}{Enter}{/Meta}');
    expect(
      sent.some((text) => text.includes('hi') && text.includes('there') && text.includes('\n')),
    ).toBe(true);
  });

  /** 非 macOS 那边按的是 Ctrl。两个都收，不嗅探平台。 */
  it('Ctrl+Enter 同样发送', async () => {
    const user = userEvent.setup();
    const sent: string[] = [];
    render(<App onSend={(payload) => sent.push(payload.text)} />);
    await typeComposer(user, '交给你');
    await user.keyboard('{Control>}{Enter}{/Control}');

    expect(sent.some((text) => text.includes('交给你'))).toBe(true);
  });

  /**
   * **Shift+Enter 照旧换行**：它本来就是换行，翻转之后仍然是——不该因为改了
   * 主键就把一个人人都会的习惯也废掉。
   */
  it('Shift+Enter 仍然只换行', async () => {
    const user = userEvent.setup();
    const sent: string[] = [];
    render(
      <App
        initial={{ ...initialState(), composerSendShortcut: 'enter' }}
        onSend={(payload) => sent.push(payload.text)}
      />,
    );
    await typeComposer(user, 'hi');
    await user.keyboard('{Shift>}{Enter}{/Shift}');

    expect(sent).toEqual([]);
  });

  it('思考中发送钮是停止，不是再提交', () => {
    render(
      <App
        initial={{
          ...initialState(),
          route: 'transcript',
          currentSessionId: 'a',
          sessions: [{ sessionId: 'a', workspaceId: 'w', phase: 'running', pendingRequests: [] }],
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
