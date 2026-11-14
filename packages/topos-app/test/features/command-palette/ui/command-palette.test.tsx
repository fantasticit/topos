import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CommandPalette } from '@/features/command-palette/ui/CommandPalette.js';
import type { UiSession } from '@/features/conversation/model/index.js';
import { DEFAULT_APP_SHORTCUTS } from '@/features/preferences/model/index.js';
import { openOverlayCount } from '@/shared/ui/overlay-registry.js';

afterEach(cleanup);

function session(one: Partial<UiSession> & { sessionId: string }): UiSession {
  return { workspaceId: 'w-1', phase: 'idle', pendingRequests: [], ...one };
}

const SESSIONS = [
  session({ sessionId: 's-1', title: '季度绩效评语汇总', createdAt: 300 }),
  session({ sessionId: 's-2', title: '成本归因分析', createdAt: 200 }),
  session({ sessionId: 's-9', title: '别处的绩效台账', workspaceId: 'w-2', createdAt: 400 }),
];

function open(overrides: Partial<Parameters<typeof CommandPalette>[0]> = {}) {
  const onAction = vi.fn();
  const onClose = vi.fn();
  const view = render(
    <CommandPalette
      open
      shortcuts={DEFAULT_APP_SHORTCUTS}
      workspaceId="w-1"
      sessions={SESSIONS}
      workspaces={[
        { id: 'w-1', name: '绩效中台' },
        { id: 'w-2', name: '供应链' },
      ]}
      files={[{ id: 'f-1', name: '绩效校准说明.md', workspaceId: 'w-1' }]}
      filesTitle="文件页"
      busy={false}
      scheme="light"
      onAction={onAction}
      onClose={onClose}
      {...overrides}
    />,
  );
  return { onAction, onClose, view };
}

const input = () => document.querySelector('[data-palette-input]') as HTMLInputElement;
const rows = () =>
  [...document.querySelectorAll('[data-palette-row]')].map((node) =>
    node.getAttribute('data-palette-row'),
  );
const active = () =>
  document
    .querySelector('[data-palette-row][data-active="true"]')
    ?.getAttribute('data-palette-row');

function type(value: string) {
  fireEvent.change(input(), { target: { value } });
}

describe('命令面板', () => {
  it('打开时焦点落在输入框，并记进浮层账本', () => {
    const before = openOverlayCount();
    open();
    expect(document.activeElement).toBe(input());
    expect(openOverlayCount()).toBe(before + 1);
  });

  it('关掉之后焦点回到唤起它的那个元素，不掉回页面顶端', () => {
    const trigger = document.createElement('button');
    document.body.append(trigger);
    trigger.focus();

    const onAction = vi.fn();
    const onClose = vi.fn();
    const props = {
      shortcuts: DEFAULT_APP_SHORTCUTS,
      workspaceId: 'w-1',
      sessions: SESSIONS,
      workspaces: [{ id: 'w-1', name: '绩效中台' }],
      files: [],
      busy: false,
      scheme: 'light' as const,
      onAction,
      onClose,
    };
    const view = render(<CommandPalette open {...props} />);
    expect(document.activeElement).toBe(input());

    view.rerender(<CommandPalette open={false} {...props} />);
    expect(document.activeElement).toBe(trigger);
    trigger.remove();
  });

  it('输入后列出当前工作区的匹配任务，别的工作区不进来', () => {
    open();
    type('绩效');
    expect(rows()).toContain('task:s-1');
    expect(rows()).not.toContain('task:s-9');
  });

  it('第一行默认选中，方向键上下移动，回车执行这一行的主动作', () => {
    const { onAction } = open();
    type('绩效');
    expect(active()).toBe('task:s-1');
    fireEvent.keyDown(input(), { key: 'ArrowDown' });
    expect(active()).toBe('command:new-task-with');
    fireEvent.keyDown(input(), { key: 'ArrowUp' });
    expect(active()).toBe('task:s-1');
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(onAction).toHaveBeenCalledWith({ type: 'open-session', sessionId: 's-1' });
  });

  it('方向键选到视野之外的行时，把它滚进来', () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    open();
    // 空查询那一屏本来就长：最近任务列到第八条，键盘往下走会走出可视区。
    fireEvent.keyDown(input(), { key: 'ArrowDown' });
    expect(scrollIntoView).toHaveBeenCalled();
  });

  it('鼠标划过某一行不触发滚动——那一行本来就在眼皮底下', () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    open();
    type('绩效');
    fireEvent.mouseMove(
      document.querySelector('[data-palette-row="command:new-task-with"]') as Element,
    );
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it('命中的那几个字被标出来，让用户看得出这一行为什么会出现', () => {
    open();
    type('绩效');
    const marks = [...document.querySelectorAll('[data-palette-row="task:s-1"] mark')];
    expect(marks.map((node) => node.textContent)).toEqual(['绩效']);
  });

  it('⌘回车不看选中行，一律以输入内容开始新任务', () => {
    const { onAction } = open();
    type('绩效');
    fireEvent.keyDown(input(), { key: 'Enter', metaKey: true });
    expect(onAction).toHaveBeenCalledWith({ type: 'new-task-with', text: '绩效' });
  });

  it('点了范围芯片之后，键盘还在面板手里', () => {
    open();
    const chip = document.querySelector('[data-palette-scope="task"]') as HTMLElement;
    // 真实浏览器点按钮会把焦点移过去（jsdom 不会），所以这里手动摆成那个样子再点。
    chip.focus();
    fireEvent.click(chip);
    // 键盘处理挂在输入框上：焦点留在按钮上的话，此后 Esc / 方向键 / 回车全不响应。
    expect(document.activeElement).toBe(input());
  });

  it('输入框首位打一个 > 就进命令范围，退格退回全部结果', () => {
    open();
    type('>');
    expect(document.querySelector('[data-palette-scope="command"]')?.getAttribute('data-on')).toBe(
      'true',
    );
    fireEvent.keyDown(input(), { key: 'Backspace' });
    expect(document.querySelector('[data-palette-scope="all"]')?.getAttribute('data-on')).toBe(
      'true',
    );
  });

  it('按不动的命令回车什么都不做', () => {
    const { onAction } = open();
    type('>停止');
    expect(
      document
        .querySelector('[data-palette-row="command:stop-generation"]')
        ?.getAttribute('data-disabled'),
    ).toBe('true');
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(onAction).not.toHaveBeenCalled();
  });

  it('选中行的右端写明这一次回车会做什么，且它跟着选中走', () => {
    open();
    fireEvent.change(input(), { target: { value: '绩效' } });
    const hint = () => document.querySelector('[data-palette-enter]');
    // 第一行是任务；往下走到文件那一行，同一个「打开」指的是另一件事。
    expect(hint()?.getAttribute('data-palette-enter')).toBe('open-session');
    fireEvent.keyDown(input(), { key: 'ArrowDown' });
    fireEvent.keyDown(input(), { key: 'ArrowDown' });
    expect(hint()?.getAttribute('data-palette-enter')).toBe('open-file');
    // 只有选中那一行有这句话——每行都写等于没写。
    expect(document.querySelectorAll('[data-palette-enter]')).toHaveLength(1);
    /*
     * **这一格守的是"写了字"，不是"写的是哪几个字"**（文案改了不该红）。少了它，
     * 把那句话删光只留一个 `↵` 图标，上面几条断言照样全绿——而 spec 与 UX-02 要的
     * 恰恰是那句话。
     */
    expect((hint()?.textContent ?? '').trim()).not.toBe('');
  });

  it('右箭头摊开这一行的动作表，左箭头收起，面板不关', () => {
    const { onClose } = open();
    type('绩效');
    fireEvent.keyDown(input(), { key: 'ArrowRight' });
    expect(document.querySelector('[data-palette-actions]')).not.toBeNull();
    fireEvent.keyDown(input(), { key: 'ArrowLeft' });
    expect(document.querySelector('[data-palette-actions]')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('光标不在末尾时，→ 归输入框自己管——那是文本编辑键', () => {
    open();
    type('绩效');
    input().setSelectionRange(0, 0);
    fireEvent.keyDown(input(), { key: 'ArrowRight' });
    expect(document.querySelector('[data-palette-actions]')).toBeNull();
  });

  it('确认盖着的时候，方向键不再去动下面那张表', () => {
    open();
    type('绩效');
    fireEvent.keyDown(input(), { key: 'ArrowRight' });
    fireEvent.click(document.querySelector('[data-palette-row="task:s-1/archive"]') as Element);
    expect(document.querySelector('[data-palette-confirm]')).not.toBeNull();

    fireEvent.keyDown(input(), { key: 'ArrowRight' });
    expect(document.querySelector('[data-palette-actions]')).toBeNull();
    expect(document.querySelector('[data-palette-confirm]')).not.toBeNull();
  });

  it('确认盖着的时候，读屏不再被指向一个不存在的行', () => {
    open();
    type('绩效');
    expect(input().getAttribute('aria-activedescendant')).not.toBeNull();

    fireEvent.keyDown(input(), { key: 'ArrowRight' });
    fireEvent.click(document.querySelector('[data-palette-row="task:s-1/archive"]') as Element);
    // 确认那一层把结果区与吸底区都换掉了，这时候还指着某一行就是指向一个不在 DOM 里的 id。
    expect(input().getAttribute('aria-activedescendant')).toBeNull();
  });

  it('归档要在面板内确认一次，取消后回到刚才那份结果', () => {
    const { onAction } = open();
    type('绩效');
    fireEvent.keyDown(input(), { key: 'ArrowRight' });
    fireEvent.click(document.querySelector('[data-palette-row="task:s-1/archive"]') as Element);
    expect(onAction).not.toHaveBeenCalled();
    expect(document.querySelector('[data-palette-confirm]')).not.toBeNull();

    fireEvent.keyDown(input(), { key: 'Escape' });
    expect(document.querySelector('[data-palette-confirm]')).toBeNull();
    expect(rows()).toContain('task:s-1');

    fireEvent.keyDown(input(), { key: 'ArrowRight' });
    fireEvent.click(document.querySelector('[data-palette-row="task:s-1/archive"]') as Element);
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(onAction).toHaveBeenCalledWith({ type: 'archive-session', sessionId: 's-1' });
  });

  it('Esc 一层一次：先收动作表，再清输入，最后才关面板', () => {
    const { onClose } = open();
    type('绩效');
    fireEvent.keyDown(input(), { key: 'ArrowRight' });

    fireEvent.keyDown(input(), { key: 'Escape' });
    expect(document.querySelector('[data-palette-actions]')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.keyDown(input(), { key: 'Escape' });
    expect(input().value).toBe('');
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.keyDown(input(), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('扩大到全部工作区：等的时候只盖住自己那一块，回来之后别处的任务才进来', async () => {
    let release = () => {};
    const onExpandScope = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    open({ onExpandScope });
    type('绩效');
    fireEvent.click(document.querySelector('[data-palette-row="extra:expand-scope"]') as Element);

    expect(onExpandScope).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[data-palette-pending]')).not.toBeNull();
    expect(rows()).toContain('task:s-1');

    release();
    await waitFor(() => expect(document.querySelector('[data-palette-pending]')).toBeNull());
    expect(rows()).toContain('task:s-9');
  });

  it('取消之后，迟到回来的那次搜索不许把范围悄悄扩大', async () => {
    let release = () => {};
    const onExpandScope = vi.fn(
      (_signal: AbortSignal) =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    open({ onExpandScope });
    type('绩效');
    fireEvent.click(document.querySelector('[data-palette-row="extra:expand-scope"]') as Element);
    expect(document.querySelector('[data-palette-pending]')).not.toBeNull();

    // 中途反悔：Esc 先取消这次搜索，面板留着。
    fireEvent.keyDown(input(), { key: 'Escape' });
    expect(document.querySelector('[data-palette-pending]')).toBeNull();
    expect(onExpandScope.mock.calls[0]?.[0].aborted).toBe(true);

    release();
    await waitFor(() => expect(onExpandScope).toHaveBeenCalledTimes(1));
    expect(rows()).not.toContain('task:s-9');
  });

  it('扩大范围失败时给出错误与重试，已有结果不被清掉', async () => {
    const onExpandScope = vi.fn(() => Promise.reject(new Error('后台服务未响应')));
    open({ onExpandScope });
    type('绩效');
    fireEvent.click(document.querySelector('[data-palette-row="extra:expand-scope"]') as Element);

    await waitFor(() =>
      expect(document.querySelector('[data-palette-notice="error"]')).not.toBeNull(),
    );
    expect(rows()).toContain('task:s-1');

    fireEvent.click(document.querySelector('[data-palette-retry]') as Element);
    expect(onExpandScope).toHaveBeenCalledTimes(2);
  });

  it('失败之后也可以就此收手，只看当前工作区已经拿到的那批', async () => {
    const onExpandScope = vi.fn(() => Promise.reject(new Error('后台服务未响应')));
    open({ onExpandScope });
    type('绩效');
    fireEvent.click(document.querySelector('[data-palette-row="extra:expand-scope"]') as Element);
    await waitFor(() =>
      expect(document.querySelector('[data-palette-notice="error"]')).not.toBeNull(),
    );

    fireEvent.click(document.querySelector('[data-palette-narrow]') as Element);
    expect(document.querySelector('[data-palette-notice="error"]')).toBeNull();
    expect(rows()).toContain('task:s-1');
  });

  it('换一个查询就把上一次的失败收起来——那块说的是上一次的事', async () => {
    const onExpandScope = vi.fn(() => Promise.reject(new Error('后台服务未响应')));
    open({ onExpandScope });
    type('绩效');
    fireEvent.click(document.querySelector('[data-palette-row="extra:expand-scope"]') as Element);
    await waitFor(() =>
      expect(document.querySelector('[data-palette-notice="error"]')).not.toBeNull(),
    );

    type('成本');
    expect(document.querySelector('[data-palette-notice="error"]')).toBeNull();
  });

  it('一条都没匹配上时给出空态，第一条出路是以这句话开始新任务', () => {
    const { onAction } = open();
    type('离职交接清单模板');
    expect(document.querySelector('[data-palette-notice="empty"]')).not.toBeNull();
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(onAction).toHaveBeenCalledWith({ type: 'new-task-with', text: '离职交接清单模板' });
  });
});
