/**
 * 嵌套玻璃不能把 backdrop-filter 直接挂在共同祖先上。
 *
 * 带 backdrop-filter 的工作区会建立新的 backdrop root；输入坞位于其内部时只能采样工作区
 * 已合成的均匀表面，看不到最底层采样信号。工作区的滤镜必须落在非交互伪层，正文与输入坞
 * 作为它的同层内容位于上方。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const SHEET = readFileSync(
  path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../../src/shared/theme/glass-surfaces.css',
  ),
  'utf8',
);

function blockOf(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  const block = new RegExp(`${escaped}\\s*\\{([^}]*)\\}`, 'u').exec(SHEET)?.[1];
  if (block === undefined) {
    throw new Error(`缺少样式块：${selector}`);
  }
  return block;
}

describe('嵌套玻璃的合成层级', () => {
  it('工作区容器不建立 backdrop root，滤镜由它的非交互伪层承担', () => {
    const workspace = blockOf(":root body [data-glass-surface='workspace']");
    const material = blockOf(":root body [data-glass-surface='workspace']::before");

    expect(workspace).toContain('backdrop-filter: none');
    expect(material).toContain('pointer-events: none');
    expect(material).toContain('backdrop-filter: var(--hyalite, var(--glass-workspace-filter))');
  });
});
