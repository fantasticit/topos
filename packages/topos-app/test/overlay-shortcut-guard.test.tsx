import { cleanup, fireEvent, render, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AppDrawer, AppModal } from '@/AppOverlay.js';
import { useAppShortcuts } from '@/use-app-shortcuts.js';
import { initialState } from '@/app-state.js';

afterEach(cleanup);

/**
 * 让位的判据落在应用自己的账本上（`overlay-registry.ts`），因此这几份用例走的是应用的
 * 浮层包装。渲染的仍是真实的 antd 组件，只是开合多了一次登记。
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
  ['对话框', (open: boolean) => <AppModal open={open} footer={null} />],
  ['抽屉', (open: boolean) => <AppDrawer open={open} />],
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

/**
 * `Modal` 没有 `motionDeadline`，而 `.ant-modal-wrap` 的 `display: none` 要等出场动画报
 * 结束才写上。真实浏览器里那一下不来（出场途中祖先被置 `display: none` 一类），标记就
 * 永远写不上——这份用例把那一刻造出来：浮层已经关了，DOM 上却还是「看着开着」的样子。
 *
 * 判据落在应用自己的记账上时，这里照常恢复；落在 DOM 上时，这一屏的快捷键全部失效。
 */
it('浮层已关但收起标记没写上时，快捷键照常恢复', async () => {
  const toggleSidebar = vi.fn();
  shortcutHook(toggleSidebar);
  const view = render(<AppModal open={false} footer={null} />);

  view.rerender(<AppModal open footer={null} />);
  await waitFor(() => expect(document.querySelector('[role="dialog"]')).not.toBeNull());
  view.rerender(<AppModal open={false} footer={null} />);

  // 出场动画没跑完的样子：节点还在，收起标记被抹掉。
  for (const node of document.querySelectorAll<HTMLElement>('[style*="display: none"]')) {
    node.style.removeProperty('display');
  }
  fireEvent.keyDown(window, { code: 'KeyB', ctrlKey: true });
  expect(toggleSidebar).toHaveBeenCalledOnce();
});
