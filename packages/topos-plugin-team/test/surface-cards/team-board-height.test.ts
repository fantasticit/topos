/**
 * **成员卡与留言卡平铺进对话流**（`topos-team-card-inline-flow`）。
 *
 * 卡片住在按内容高度上报的 iframe 里，卡内再有纵向滚动，对话区就叠出第二条滚动条。
 * 实际高度由 `member-card-height.browser.test.ts` 在真浏览器里量，这里守整份样式表：
 * jsdom 不做布局，而局部滚动一旦加回任何一块，真实内容才撑得出来。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const srcDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src');
const CSS = readFileSync(
  path.join(srcDir, 'surface-cards/member-board.module.css'),
  'utf8',
).replace(/\/\*[\s\S]*?\*\//g, '');

describe('团队看板的高度', () => {
  it('没有任何一块封高度', () => {
    expect(CSS).not.toMatch(/max-height:/);
  });

  it('没有任何一块自己纵向滚动', () => {
    expect(CSS).not.toMatch(/overflow(-y)?:\s*(auto|scroll)/);
  });
});
