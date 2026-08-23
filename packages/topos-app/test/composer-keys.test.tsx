/**
 * 输入卡：**Enter 换行，Cmd/Ctrl+Enter 发送**；思考中发送钮是中止，不是再扔一句。
 *
 * ## 这是一次显式的语义翻转
 *
 * 从前是反的（Enter 发送、Shift+Enter 换行）。改的理由是这个框里写的不是聊天短句，
 * 是任务描述——多行是常态，而"想换行却把话发出去了"没有撤回。发送因此要一个
 * **带修饰键**的动作：手不会顺手按到，肌肉记忆也与"提交"这件事对得上。
 *
 * 两个平台各认各的键：macOS 是 ⌘，其余是 Ctrl。**两个都收**，不去嗅探平台——
 * 嗅错的代价是这个框在那台机器上发不出去，而多认一个键没有任何代价。
 */
import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/App.js';
import { initialState } from '@/app-state.js';

afterEach(cleanup);

describe('输入卡按键与发送钮', () => {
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
    render(<App onSend={(payload) => sent.push(payload.text)} />);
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
