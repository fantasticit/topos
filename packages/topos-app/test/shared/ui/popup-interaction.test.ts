// @vitest-environment jsdom
import { createElement, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DatePicker, Dropdown, Select } from 'antd';
import { AppDrawer, AppModal } from '@/shared/ui/AppOverlay.js';
import { SurfaceConfigProvider } from '@topos/ui/shared/theme/SurfaceConfigProvider.js';

const motion = vi.hoisted(() => ({ entered: undefined as undefined | ((open: boolean) => void) }));
// 只控制入场完成边界；弹窗、触发器、菜单和选项仍使用组件库的真实实现。
vi.mock('antd', async (original) => {
  const actual = await original<typeof import('antd')>();
  const Modal = (props: ComponentProps<typeof actual.Modal>) => {
    const { afterOpenChange, ...rest } = props;
    motion.entered = afterOpenChange;
    return createElement(actual.Modal, rest);
  };
  return { ...actual, Modal: Object.assign(Modal, actual.Modal) };
});
beforeEach(() => {
  motion.entered = undefined;
  window.matchMedia = vi
    .fn()
    .mockReturnValue({ matches: false, addEventListener() {}, removeEventListener() {} });
});
afterEach(cleanup);

type TestContainerProps = { open: boolean; title: string; footer: null; children?: ReactNode };
const containers: readonly { name: string; component: ComponentType<TestContainerProps> }[] = [
  { name: 'Modal', component: AppModal },
  { name: 'Drawer', component: AppDrawer },
];
for (const { name, component: Container } of containers) {
  it.each(['select', 'dropdown', 'date'] as const)(
    `${name} 入场完成不关闭正在操作的 %s`,
    async (kind) => {
      const change = vi.fn();
      let control;
      if (kind === 'select') {
        control = createElement(Select, {
          'aria-label': '选项',
          onChange: change,
          options: [
            { value: 'first', label: '条目甲' },
            { value: 'second', label: '条目乙' },
          ],
        });
      } else if (kind === 'dropdown') {
        control = createElement(
          Dropdown,
          {
            trigger: ['click'],
            menu: { items: [{ key: 'second', label: '条目乙' }], onClick: change },
          },
          createElement('button', {}, '打开菜单'),
        );
      } else {
        control = createElement(DatePicker, { 'aria-label': '日期', onChange: change });
      }
      render(
        createElement(
          SurfaceConfigProvider,
          { scheme: 'light' },
          createElement(
            Container,
            { open: true, title: '选择', footer: null },
            createElement('input', { 'aria-label': '首项' }),
            control,
          ),
        ),
      );
      const trigger =
        kind === 'dropdown'
          ? screen.getByRole('button', { name: '打开菜单' })
          : screen.getByRole(kind === 'select' ? 'combobox' : 'textbox', {
              name: kind === 'select' ? '选项' : '日期',
            });
      await userEvent.click(trigger);
      const focused = document.activeElement;
      await act(async () => motion.entered?.(true));
      expect(document.activeElement).toBe(focused);
      const selector = {
        select: '.ant-select-item-option[title="条目乙"]',
        dropdown: '.ant-dropdown-menu-item',
        date: '.ant-picker-cell-in-view:not(.ant-picker-cell-disabled) .ant-picker-cell-inner',
      }[kind];
      const option = document.querySelector(selector);
      expect(option).not.toBeNull();
      await userEvent.click(option!);
      expect(change).toHaveBeenCalledTimes(1);
      if (kind === 'select') {
        expect(change).toHaveBeenCalledWith('second', expect.anything());
      }
    },
  );
}
