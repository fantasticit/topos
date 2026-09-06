import { cleanup, fireEvent, render, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Drawer, Modal } from 'antd';
import { useAppShortcuts } from '@/use-app-shortcuts.js';
import { initialState } from '@/app-state.js';

afterEach(cleanup);

/**
 * 快捷键让位的判据依赖 antd 收起浮层的两种做法——对话框给外层包装挂内联 `display: none`，
 * 抽屉换成 `-content-wrapper-hidden` 类名，两种都留着节点。这两份用例渲染真实的 `Modal`
 * 与 `Drawer`，antd 换了做法它们就会红。
 */
function shortcutHook(toggleSidebar: () => void) {
  return renderHook(() =>
    useAppShortcuts({
      state: initialState(),
      dispatch: vi.fn(),
      toggleSidebar,
      onNew: vi.fn(),
      onFind: vi.fn(),
      onArtifacts: vi.fn(),
      onStop: vi.fn(),
      busy: false,
    }),
  );
}

it.each([
  ['对话框', (open: boolean) => <Modal open={open} footer={null} />],
  ['抽屉', (open: boolean) => <Drawer open={open} />],
])('%s开着时快捷键让位，收起之后快捷键回来', async (_name, overlay) => {
  const toggleSidebar = vi.fn();
  shortcutHook(toggleSidebar);
  const view = render(overlay(false));

  view.rerender(overlay(true));
  await waitFor(() => expect(document.querySelector('[role="dialog"]')).not.toBeNull());
  // 焦点未必在浮层里，判据不能只靠焦点归属：这里从 window 派发，target 不是元素。
  fireEvent.keyDown(window, { code: 'KeyB', ctrlKey: true });
  expect(toggleSidebar).not.toHaveBeenCalled();

  view.rerender(overlay(false));
  /*
   * 收起标记在 `rerender` 返回时就写上了，因此这里不需要等：jsdom 没有 `AnimationEvent`
   * 与 `TransitionEvent`，`CSSMotion` 的 `supportTransition` 为假，离场动画一次都不跑。
   * 换到带动画的测试环境（browser mode、happy-dom）这条会稳定变红而不是时红时绿——那时
   * 该补的是等收起标记出现的条件等待，不是把断言放宽。
   */
  fireEvent.keyDown(window, { code: 'KeyB', ctrlKey: true });
  expect(toggleSidebar).toHaveBeenCalledOnce();
});
