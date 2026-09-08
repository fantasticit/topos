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
    if (method === 'library.search') {
      /*
       * **按宿主的真实形状答：单空间那一档不带 `workspaceId`**
       *（`library-rpc.ts` 的 `artifactRowOf` 不写这个字段）。界面要自己把出处盖上，
       * 否则整批被范围过滤静默滤掉——这条用例守的就是那一下。
       */
      return [
        {
          id: 'a1',
          name: '绩效校准说明.md',
          kind: 'document',
          status: 'available',
          bytes: 128,
          createdAt: 1,
          mediaType: 'text/markdown',
          sessionId: 's1',
        },
      ];
    }
    if (method === 'library.retrieve') {
      return { mediaType: 'text/markdown', bytes: btoa('# 校准口径') };
    }
    if (['skill.list', 'expert.list', 'library.search-all'].includes(method)) {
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

it('面板打开时把当前工作区的产物拉进来——「我的文件」那一格不能只有当前任务那几件', async () => {
  const bridge = fakeBridge();
  render(
    <App bridge={bridge} initial={{ ...initialState(), workspaceId: 'w', sessions: SESSIONS }} />,
  );
  fireEvent.keyDown(window, { code: 'KeyK', ctrlKey: true });

  await waitFor(() =>
    expect(bridge.call).toHaveBeenCalledWith('library.search', { workspaceId: 'w' }),
  );

  /*
   * **断言必须落在"那一行画出来了"这一层。**
   *
   * 只断言 RPC 发出去过，区分力是零：宿主答的行不带出处，界面若不盖上，整批会被范围
   * 过滤静默滤掉——面板上那一格恒为 0，而 RPC 断言照样绿。第三轮的 bug 就是这么溜过去的。
   */
  const input = document.querySelector('[data-palette-input]') as HTMLInputElement;
  fireEvent.change(input, { target: { value: '校准' } });
  await waitFor(() =>
    expect(document.querySelector('[data-palette-row="file:a1"]')).not.toBeNull(),
  );
});

it('回车一个不属于当前任务的文件，把它在文件管理器里定位出来', async () => {
  const bridge = fakeBridge();
  render(
    <App bridge={bridge} initial={{ ...initialState(), workspaceId: 'w', sessions: SESSIONS }} />,
  );
  fireEvent.keyDown(window, { code: 'KeyK', ctrlKey: true });
  const input = document.querySelector('[data-palette-input]') as HTMLInputElement;
  fireEvent.change(input, { target: { value: '校准' } });
  await waitFor(() =>
    expect(document.querySelector('[data-palette-row="file:a1"]')).not.toBeNull(),
  );

  fireEvent.click(document.querySelector('[data-palette-row="file:a1"]') as Element);

  /*
   * **出处要一起交出去**：宿主按它取工作区，不传就落到当前选中的那个——而面板搜得到
   * 别处的文件。这条断言同时钉住"文件行的主动作是定位"这条裁决。
   */
  await waitFor(() =>
    expect(bridge.call).toHaveBeenCalledWith('library.reveal', { id: 'a1', workspaceId: 'w' }),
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

/**
 * **守的是"浮层开着时应用级快捷键让位"**，所以用的必须是一个**带修饰键**的绑定。
 *
 * 这条用例第一版用的是 `Escape`：它照样绿，但绿的原因与浮层无关——裸 `Esc` 落在输入
 * 控件里时被 `yieldsToTextField` 挡住了，把让位那一整段守卫删掉它也不会红（独立评审
 * 实测）。`⌘B` 没有那层豁免，收起侧边栏又是看得见的。
 */
it('面板打开时应用级快捷键让位——⌘B 不会把侧边栏收起来', () => {
  const bridge = fakeBridge();
  render(
    <App bridge={bridge} initial={{ ...initialState(), workspaceId: 'w', sessions: SESSIONS }} />,
  );
  const collapsed = () => document.querySelector('[data-sidebar]')?.getAttribute('data-collapsed');
  const before = collapsed();

  fireEvent.keyDown(window, { code: 'KeyK', ctrlKey: true });
  expect(document.querySelector('[data-palette]')).not.toBeNull();
  fireEvent.keyDown(window, { code: 'KeyB', ctrlKey: true });

  expect(collapsed()).toBe(before);
  expect(document.querySelector('[data-palette]')).not.toBeNull();
});

it('面板关掉之后，同一个 ⌘B 又管用了', () => {
  const bridge = fakeBridge();
  render(
    <App bridge={bridge} initial={{ ...initialState(), workspaceId: 'w', sessions: SESSIONS }} />,
  );
  const collapsed = () => document.querySelector('[data-sidebar]')?.getAttribute('data-collapsed');
  const before = collapsed();

  fireEvent.keyDown(window, { code: 'KeyK', ctrlKey: true });
  fireEvent.keyDown(document.querySelector('[data-palette-input]') as Element, { key: 'Escape' });
  expect(document.querySelector('[data-palette]')).toBeNull();

  fireEvent.keyDown(window, { code: 'KeyB', ctrlKey: true });
  expect(collapsed()).not.toBe(before);
});
