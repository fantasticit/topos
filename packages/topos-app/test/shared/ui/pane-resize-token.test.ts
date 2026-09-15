/**
 * **命中区宽度只有一个数。**
 *
 * 它同时是栅格里那一轨的宽度（三处 CSS）与算「另一侧还剩多少」时扣掉的那一块
 * （`PANE_RESIZE_HANDLE_WIDTH`）。两边对不上时，夹紧会按错误的可用宽度算——而屏幕上
 * 只表现为拖到头时差几个像素，没有任何一处会报错。
 *
 * 这一条钉的是**两份声明相等**，不是某个视觉效果；CSS 那一侧读文件文本，与
 * `agent-avatar` 那条守样式表的用例同一个形态。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, it } from 'vitest';

import { PANE_RESIZE_HANDLE_WIDTH } from '@/shared/ui/use-pane-resize.js';

it('token 与 JS 常量是同一个数', () => {
  const srcDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src');
  const tokens = readFileSync(path.join(srcDir, 'shared/theme/tokens.css'), 'utf8');
  const declared = /--pane-resize-handle-width:\s*(\d+)px/u.exec(tokens);

  expect(declared).not.toBeNull();
  expect(Number(declared?.[1])).toBe(PANE_RESIZE_HANDLE_WIDTH);
});
