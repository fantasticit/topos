import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import {
  ConversationHeaderProvider,
  useConversationHeader,
} from '@/features/conversation/ui/conversation-header-context.js';
import { ConversationOutline } from '@/features/conversation/ui/transcript/ConversationOutline.js';
import type { TranscriptBlock } from '@/features/conversation/model/transcript/transcript-types.js';

/*
 * 守的不变量（U03）：每轮一格刻度，只有 1 轮时整个目录不出现；宽窗悬停 / 聚焦刻度弹出
 * 目录，窄窗由工具栏按钮打开同一份列表；↑↓ 移动、Enter 跳到该轮的用户消息、Esc 关闭
 * 并把焦点留在 / 还给触发处。
 */
afterEach(cleanup);

function HeaderTarget() {
  const header = useConversationHeader();
  return <div ref={header.attach} data-header-slot />;
}

function user(id: string, text: string): TranscriptBlock {
  return { kind: 'user', row: { id, kind: 'text', role: 'user', frozen: true, seq: 0, text } };
}

function reply(id: string): TranscriptBlock {
  return {
    kind: 'assistant',
    rows: [{ id, kind: 'text', role: 'assistant', frozen: true, seq: 0, text: '处理结果' }],
  };
}

const blocks: TranscriptBlock[] = [
  user('u1', '核对输入'),
  reply('a1'),
  user('u2', '整理清单'),
  reply('a2'),
  user('u3', ''),
  reply('a3'),
];

function container(width: number): HTMLElement {
  const node = document.createElement('div');
  Object.defineProperty(node, 'clientWidth', { configurable: true, get: () => width });
  return node;
}

function setup(options: { width: number; items?: TranscriptBlock[]; header?: boolean }) {
  const navigate = vi.fn();
  const view = render(
    <ConversationHeaderProvider>
      {options.header === true ? <HeaderTarget /> : null}
      <ConversationOutline
        blocks={options.items ?? blocks}
        activeId="a2"
        container={container(options.width)}
        onNavigate={navigate}
      />
    </ConversationHeaderProvider>,
  );
  const ticks = () => [...document.querySelectorAll<HTMLElement>('[data-outline-tick]')];
  const panel = () => document.querySelector<HTMLElement>('[data-outline-panel]');
  return { view, navigate, ticks, panel };
}

it('只有 1 轮时宽窗与窄窗都不出现目录', () => {
  const wide = setup({ width: 1200, items: [user('u1', '核对输入'), reply('a1')] });
  expect(wide.ticks()).toHaveLength(0);
  cleanup();
  setup({ width: 600, header: true, items: [user('u1', '核对输入'), reply('a1')] });
  expect(screen.queryByRole('button', { name: '对话目录' })).toBeNull();
});

it('宽窗每轮一格，当前轮按所在轮次标出；聚焦弹出目录，↑↓ 移动，Enter 跳到该轮', () => {
  const fixture = setup({ width: 1200, header: true });
  // 宽窗不在工具栏放按钮。
  expect(screen.queryByRole('button', { name: '对话目录' })).toBeNull();
  const ticks = fixture.ticks();
  expect(ticks).toHaveLength(3);
  // 当前位置落在第 2 轮的回复里，标出的是第 2 轮。
  expect(ticks.map((tick) => tick.getAttribute('aria-current'))).toEqual([null, 'location', null]);
  // 只有当前那一格在 Tab 序列里。
  expect(ticks.map((tick) => tick.tabIndex)).toEqual([-1, 0, -1]);
  expect(fixture.panel()).toBeNull();
  act(() => ticks[1]!.focus());
  expect(fixture.panel()).not.toBeNull();
  fireEvent.keyDown(ticks[1]!, { key: 'ArrowDown' });
  expect(document.activeElement).toBe(ticks[2]);
  fireEvent.keyDown(ticks[2]!, { key: 'ArrowUp' });
  fireEvent.keyDown(ticks[1]!, { key: 'ArrowUp' });
  expect(document.activeElement).toBe(ticks[0]);
  fireEvent.click(ticks[0]!);
  expect(fixture.navigate).toHaveBeenCalledWith('u1');
});

it('宽窗 Esc 关闭目录、焦点留在刻度；悬停弹出，点目录项跳到该轮', () => {
  const fixture = setup({ width: 1200 });
  const ticks = fixture.ticks();
  act(() => ticks[0]!.focus());
  fireEvent.keyDown(ticks[0]!, { key: 'Escape' });
  expect(fixture.panel()).toBeNull();
  expect(document.activeElement).toBe(ticks[0]);
  act(() => ticks[0]!.blur());
  const nav = screen.getByRole('navigation', { name: '对话目录' });
  fireEvent.mouseEnter(nav);
  const panel = fixture.panel();
  expect(panel).not.toBeNull();
  const items = panel!.querySelectorAll<HTMLElement>('[data-outline-item]');
  expect([...items].map((item) => item.dataset.outlineItem)).toEqual(['u1', 'u2', 'u3']);
  fireEvent.click(items[2]!);
  expect(fixture.navigate).toHaveBeenCalledWith('u3');
  fireEvent.mouseLeave(nav);
  expect(fixture.panel()).toBeNull();
});

it('窄窗不画刻度，工具栏按钮打开同一份列表；↑↓ Enter 跳转，Esc 归还焦点', () => {
  const fixture = setup({ width: 600, header: true });
  expect(fixture.ticks()).toHaveLength(0);
  const trigger = screen.getByRole('button', { name: '对话目录' });
  expect(document.querySelector('[data-header-slot]')?.contains(trigger)).toBe(true);
  fireEvent.click(trigger);
  const list = document.querySelector<HTMLElement>('[data-outline-list]');
  expect(list).not.toBeNull();
  const items = within(list!).getAllByRole('button');
  expect(items.map((item) => item.dataset.outlineItem)).toEqual(['u1', 'u2', 'u3']);
  // 打开时焦点落在当前轮。
  expect(document.activeElement).toBe(items[1]);
  fireEvent.keyDown(items[1]!, { key: 'ArrowDown' });
  expect(document.activeElement).toBe(items[2]);
  fireEvent.keyDown(items[2]!, { key: 'Escape' });
  expect(document.querySelector('[data-outline-list]')).toBeNull();
  expect(document.activeElement).toBe(trigger);
  fireEvent.click(trigger);
  const reopened = within(document.querySelector<HTMLElement>('[data-outline-list]')!);
  fireEvent.click(reopened.getAllByRole('button')[0]!);
  expect(fixture.navigate).toHaveBeenCalledWith('u1');
  expect(document.querySelector('[data-outline-list]')).toBeNull();
});
