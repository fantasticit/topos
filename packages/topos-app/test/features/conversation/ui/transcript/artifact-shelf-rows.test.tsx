/**
 * **图在上，附件另起一行。**
 *
 * 产物架此前是一条会折行的横向流：图片网格与文件行挤在同一行里，屏幕上读成
 * 「两张图旁边吊着一个文件」——而它们不是同一类东西，图是要看的，文件行是入口。
 *
 * 判据落在**结构**上：文件那一批有没有自己的容器、它在不在图片网格之后。
 * 不判 CSS 取值（`topos/no-presentation-assertion`），也不判文案。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { FileShelf } from '@/features/conversation/ui/transcript/FileShelf.js';
import type { GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';

afterEach(cleanup);

const rows: readonly GuiRow[] = [
  { id: 'file-a1', fileId: 'a1', kind: 'file', name: '截图一.png', bytes: 10 } as GuiRow,
  { id: 'file-a2', fileId: 'a2', kind: 'file', name: '截图二.png', bytes: 10 } as GuiRow,
  { id: 'file-b1', fileId: 'b1', kind: 'file', name: '今日闲笔.md', bytes: 601 } as GuiRow,
];

it('图片网格与附件各占一行，附件排在图片之后', () => {
  const { container } = render(<FileShelf rows={rows} />);

  const shelf = container.querySelector('[data-session-file-shelf]');
  expect(shelf, '产物架没渲染出来').toBeInstanceOf(HTMLElement);
  const grid = shelf?.querySelector('[data-image-rail]');
  const files = shelf?.querySelector('[data-session-file-files]');
  expect(grid, '图片那一档没有自己的容器').toBeInstanceOf(HTMLElement);
  expect(files, '附件那一档没有自己的容器').toBeInstanceOf(HTMLElement);
  expect(files?.getAttribute('data-session-file-files-layout')).toBe('responsive-grid');

  /*
   * **两者是产物架的直接子元素，且图在前。** 少了这一条，把附件塞进图片网格里面
   * 也能让上面两句过——那正是这次要改掉的形状。
   */
  const kids = [...(shelf?.children ?? [])];
  expect(kids.indexOf(grid as Element)).toBeGreaterThanOrEqual(0);
  expect(kids.indexOf(files as Element)).toBeGreaterThan(kids.indexOf(grid as Element));
});

it('每份附件都有独立的类型、文字与动作区域', () => {
  const { container } = render(<FileShelf rows={[rows[2] as GuiRow]} />);
  const card = container.querySelector('[data-session-file-card="b1"]');

  expect(card?.querySelector('[data-session-file-icon]')).not.toBeNull();
  expect(card?.querySelector('[data-session-file-copy]')).not.toBeNull();
  expect(card?.querySelector('[data-session-file-actions]')).not.toBeNull();
});

/*
 * 只有附件、没有图片时不该凭空摆一个空的图片容器。
 * `data-image-rail` 是图片那一档本来就有的钩子，不另埋一个只给用例用的。
 */
it('这一轮没有图片时不摆空的图片容器', () => {
  const { container } = render(<FileShelf rows={[rows[2] as GuiRow]} />);

  expect(container.querySelector('[data-image-rail]')).toBeNull();
  expect(container.querySelector('[data-session-file-files]')).toBeInstanceOf(HTMLElement);
});

/*
 * **只有图片时不摆一个空的附件容器。** 这一条是变异检验逼出来的：上面那条
 * 「只有附件」的用例对「容器永远渲染」这个变异**杀不死**——那一档里容器本来就该在。
 * 空容器不是无害的：它在单列栈里仍旧吃掉一格 `gap`，屏幕上就是图下面多一道空白。
 */
it('这一轮只有图片时不摆空的附件容器', () => {
  const { container } = render(<FileShelf rows={rows.slice(0, 2)} />);

  expect(container.querySelector('[data-image-rail]')).toBeInstanceOf(HTMLElement);
  expect(container.querySelector('[data-session-file-files]')).toBeNull();
});
