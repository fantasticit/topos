/**
 * 资料库名称前面由 Ant Table 注入树形展开按钮；名称容器必须留在同一行。
 *
 * jsdom 不计算表格与浮动元素的真实几何尺寸，因此这里从样式源码钉住导致过回归的
 * 两个条件：名称使用行内弹性盒，且不能声明占满单元格的 `width: 100%`。
 * 省略号与完整名称提示的交互行为由 `library-tree-pane.test.tsx` 覆盖。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const css = readFileSync(
  path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    '../..',
    'src',
    'features/library/ui/app-library.module.css',
  ),
  'utf8',
).replace(/\/\*[\s\S]*?\*\//g, '');

function blockOf(selector: string): string {
  const start = css.indexOf(selector);
  if (start < 0) {
    return '';
  }
  return css.slice(start + selector.length, css.indexOf('}', start));
}

describe('资料库名称行布局', () => {
  it('展开按钮、图标、名称与数量保持在同一行', () => {
    const name = blockOf('.name {');

    expect(name).toMatch(/display:\s*inline-flex/);
    expect(name).not.toMatch(/(^|\n)\s*width:\s*100%/);
    expect(name).toMatch(/max-width:\s*100%/);
  });
});
