import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AppModal } from '@/shared/ui/AppOverlay.js';
import { openOverlayCount } from '@/shared/ui/overlay-registry.js';
import { ActionButton, ChoiceStrip } from '@topos/ui/v6.js';

beforeEach(() => {
  // jsdom 缺少 CSS.escape；这里只转义控件生成的组名，供 user-event 模拟原生方向键。
  vi.stubGlobal('CSS', { escape: (value: string) => value.replace(/[^a-zA-Z0-9_-]/g, '\\$&') });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('设计语言公共控件的行为契约', () => {
  it('公开模态的打开、关闭和卸载同步登记账本，不等待动画', () => {
    const baseline = openOverlayCount();
    const view = render(
      <AppModal open footer={null}>
        <input />
      </AppModal>,
    );
    expect(openOverlayCount()).toBe(baseline + 1);
    view.rerender(
      <AppModal open={false} footer={null}>
        <input />
      </AppModal>,
    );
    expect(openOverlayCount()).toBe(baseline);
    view.rerender(
      <AppModal open footer={null}>
        <input />
      </AppModal>,
    );
    expect(openOverlayCount()).toBe(baseline + 1);
    view.unmount();
    expect(openOverlayCount()).toBe(baseline);
  });

  it.each(['segment', 'tabs', 'filter'] as const)('%s 保留选中语义，禁用项不触发切换', (kind) => {
    const change = vi.fn();
    const view = render(
      <ChoiceStrip
        kind={kind}
        label="范围"
        value="a"
        onChange={change}
        items={[
          { id: 'a', label: '范围一' },
          { id: 'b', label: '范围二', disabled: true },
          { id: 'c', label: '范围三' },
        ]}
      />,
    );
    const options = kind === 'tabs' ? view.getAllByRole('tab') : view.getAllByRole('radio');
    if (kind === 'tabs') {
      expect(options[0]?.getAttribute('aria-selected')).toBe('true');
      expect(options[1]?.getAttribute('aria-disabled')).toBe('true');
    } else {
      expect((options[0] as HTMLInputElement).checked).toBe(true);
      expect((options[1] as HTMLInputElement).disabled).toBe(true);
    }
    fireEvent.click(options[1]!);
    expect(change).not.toHaveBeenCalled();
    fireEvent.click(options[2]!);
    expect(change).toHaveBeenCalledWith('c');
  });

  it('文本动作支持键盘，禁用动作不提交', async () => {
    const user = userEvent.setup();
    const run = vi.fn();
    const view = render(
      <>
        <ActionButton onClick={run}>操作</ActionButton>
        <ActionButton disabled onClick={run}>
          禁用
        </ActionButton>
      </>,
    );
    const [enabled, disabled] = view.getAllByRole('button');
    enabled!.focus();
    await user.keyboard('{Enter}');
    expect(run).toHaveBeenCalledTimes(1);
    fireEvent.click(disabled!);
    expect(run).toHaveBeenCalledTimes(1);
  });
});

it.each(['segment', 'tabs', 'filter'] as const)('%s 的方向键跳过禁用项', async (kind) => {
  const user = userEvent.setup();
  const change = vi.fn();
  const view = render(
    <ChoiceStrip
      kind={kind}
      label="分类"
      value="a"
      onChange={change}
      items={[
        { id: 'a', label: '第一类' },
        { id: 'b', label: '第二类', disabled: true },
        { id: 'c', label: '第三类' },
      ]}
    />,
  );
  const options = view.getAllByRole(kind === 'tabs' ? 'tab' : 'radio');
  options[0]!.focus();
  await user.keyboard('{ArrowRight}');
  if (kind === 'tabs') {
    // 页签采用手动激活：方向键移动焦点，Enter 才切换内容。
    await user.keyboard('{Enter}');
  }
  expect(change).toHaveBeenCalledWith('c');
});
