/**
 * 顶栏：**当前在哪、连没连上、这是哪段对话**。
 *
 * 模型档案已经在输入卡里能选、设置里能改——再在顶栏占一格只会跟输入卡抢同一条
 * 事实，而对话标题此前根本没地方放：侧栏一收，用户不知道自己在跟哪一段说话。
 *
 * 两条纪律：
 *
 *  1. **只放有真实数据的东西。** 参考实现顶栏右侧那排图标在这里没有对应能力。
 *  2. **断言落在结构与出处上**，不看措辞。
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { AppTopbar } from '@/AppTopbar.js';

afterEach(cleanup);

describe('顶栏说得出当前状态', () => {
  it('连上与没连上是两个可分辨的状态', () => {
    render(<AppTopbar route="transcript" connected={true} />);
    expect(screen.getByTestId('topbar').getAttribute('data-connected')).toBe('true');

    cleanup();
    render(<AppTopbar route="transcript" connected={false} />);
    expect(screen.getByTestId('topbar').getAttribute('data-connected')).toBe('false');
  });

  it('不在顶栏报模型——模型在输入卡里选，不在这里占格', () => {
    render(<AppTopbar route="transcript" connected={true} />);

    expect(document.querySelector('[data-topbar-model]')).toBeNull();
    expect(document.querySelector('[data-testid="topbar-model"]')).toBeNull();
  });

  it('对话页中间写出这段对话的标题，带着会话标识', () => {
    render(
      <AppTopbar route="transcript" connected={true} threadId="s1" threadTitle="第一问：修顶栏" />,
    );

    const thread = document.querySelector('[data-topbar-thread]');
    expect(thread?.getAttribute('data-session-id')).toBe('s1');
    expect(thread?.getAttribute('data-thread-title')).toBe('第一问：修顶栏');
  });

  it('没有对话时中间不占一块空标题', () => {
    render(<AppTopbar route="library" connected={true} />);

    expect(document.querySelector('[data-topbar-thread]')).toBeNull();
  });

  it('对话页不写路由标题，其它页才标当前在哪', () => {
    render(<AppTopbar route="transcript" connected={true} />);
    expect(document.querySelector('[data-testid="topbar-title"]')).toBeNull();

    for (const route of ['launchpad', 'library', 'connectors'] as const) {
      cleanup();
      render(<AppTopbar route={route} connected={true} />);
      expect(screen.getByTestId('topbar-title').getAttribute('data-topbar-route')).toBe(route);
    }
  });
});

describe('不放没有功能的按钮', () => {
  it('顶栏里一个 button 都没有——有能力再加，别先画一排死按钮', () => {
    render(<AppTopbar route="transcript" connected={true} />);

    expect(screen.getByTestId('topbar').querySelectorAll('button')).toHaveLength(0);
  });
});
