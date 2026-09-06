import { act, cleanup, fireEvent, render, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Drawer, Modal } from 'antd';
import { useAppShortcuts } from '@/use-app-shortcuts.js';
import { initialState } from '@/app-state.js';

afterEach(cleanup);

/**
 * 判据依赖 antd 收起浮层的两种做法（对话框挂内联 `display: none`，抽屉换 `-hidden` 类名）。
 * 这两份用例渲染真实的 Modal 与 Drawer，antd 换了做法它们就会红。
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

async function settle(ms: number) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

it.each([
  ['对话框', (open: boolean) => <Modal open={open} footer={null} />],
  ['抽屉', (open: boolean) => <Drawer open={open} />],
])('%s开着时快捷键让位，关掉之后快捷键回来', async (_name, overlay) => {
  const toggleSidebar = vi.fn();
  shortcutHook(toggleSidebar);
  const view = render(overlay(false));

  view.rerender(overlay(true));
  await settle(60);
  // 焦点未必在浮层里（进场动画、点掉一个随即禁用的按钮都会让它留在外面）。
  document.body.focus();
  fireEvent.keyDown(window, { code: 'KeyB', ctrlKey: true });
  expect(toggleSidebar).not.toHaveBeenCalled();

  view.rerender(overlay(false));
  await settle(500);
  fireEvent.keyDown(window, { code: 'KeyB', ctrlKey: true });
  expect(toggleSidebar).toHaveBeenCalledOnce();
});
