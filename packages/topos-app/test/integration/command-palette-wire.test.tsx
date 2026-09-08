import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

afterEach(cleanup);

const SESSIONS = [
  {
    sessionId: 's1',
    workspaceId: 'w',
    phase: 'idle' as const,
    pendingRequests: [],
    title: '季度绩效评语汇总',
    createdAt: 100,
  },
];

function fakeBridge() {
  const call = vi.fn(async (method: string) => {
    if (method === 'session.list') {
      return SESSIONS;
    }
    if (method === 'workspace.list') {
      return [{ id: 'w', name: '绩效中台' }];
    }
    if (method === 'desktop.settings') {
      // 跳过起始引导：这几条用例守的是面板接线，不是第一次启动的那几屏。
      return { nameSkipped: true, workspaceId: 'w' };
    }
    if (method === 'model.list') {
      return { currentId: null, profiles: [] };
    }
    if (['skill.list', 'expert.list', 'library.search', 'library.search-all'].includes(method)) {
      return [];
    }
    return { ok: true };
  });
  return {
    call,
    attach: vi.fn(),
    subscribe: () => () => undefined,
    close: vi.fn(),
    closed: new Promise<void>(() => undefined),
  };
}

it('命令面板接到了应用快捷键上', () => {
  render(<App initial={initialState()} />);
  fireEvent.keyDown(window, { code: 'KeyK', ctrlKey: true });
  expect(document.querySelector('[data-palette]')).not.toBeNull();
});

it('面板里选中一条任务并回车，应用真的切到那条任务上', async () => {
  const bridge = fakeBridge();
  render(
    <App bridge={bridge} initial={{ ...initialState(), workspaceId: 'w', sessions: SESSIONS }} />,
  );
  fireEvent.keyDown(window, { code: 'KeyK', ctrlKey: true });
  const input = document.querySelector('[data-palette-input]') as HTMLInputElement;
  fireEvent.change(input, { target: { value: '绩效' } });
  // 等那条任务真的出现在结果里再回车：抢在渲染之前按下去，回车执行的会是别的行。
  await waitFor(() =>
    expect(document.querySelector('[data-palette-row="task:s1"]')).not.toBeNull(),
  );
  fireEvent.keyDown(input, { key: 'Enter' });

  // 面板收起来了，且这一下真的把"当前任务"设上了——再唤起一次，归档命令不再是禁用的。
  expect(document.querySelector('[data-palette]')).toBeNull();
  fireEvent.keyDown(window, { code: 'KeyK', ctrlKey: true });
  const again = document.querySelector('[data-palette-input]') as HTMLInputElement;
  fireEvent.change(again, { target: { value: '>归档' } });
  await waitFor(() =>
    expect(
      document.querySelector('[data-palette-row="command:archive"]')?.getAttribute('data-disabled'),
    ).toBe('false'),
  );
});

it('侧边栏那枚放大镜就是面板的入口，侧栏里不再单独摆一个搜索框', () => {
  const bridge = fakeBridge();
  render(
    <App bridge={bridge} initial={{ ...initialState(), workspaceId: 'w', sessions: SESSIONS }} />,
  );

  expect(document.querySelector('[data-session-search]')).toBeNull();
  fireEvent.click(document.querySelector('[data-session-search-toggle]') as Element);
  expect(document.querySelector('[data-palette]')).not.toBeNull();
});

it('面板打开时应用级快捷键让位，Esc 不会掐掉正在执行的任务', () => {
  const bridge = fakeBridge();
  render(
    <App
      bridge={bridge}
      initial={{
        ...initialState(),
        workspaceId: 'w',
        currentSessionId: 's1',
        route: 'transcript',
        sessions: [{ ...SESSIONS[0]!, phase: 'running' as const }],
      }}
    />,
  );
  fireEvent.keyDown(window, { code: 'KeyK', ctrlKey: true });
  const input = document.querySelector('[data-palette-input]') as HTMLInputElement;
  fireEvent.change(input, { target: { value: '绩效' } });
  fireEvent.keyDown(input, { key: 'Escape' });

  expect(bridge.call).not.toHaveBeenCalledWith('session.interrupt', expect.anything());
  expect(document.querySelector('[data-palette]')).not.toBeNull();
});
