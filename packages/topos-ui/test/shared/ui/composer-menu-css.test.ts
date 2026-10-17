/**
 * 菜单面板"向下展开"那一档的样式契约。
 *
 * 面板基础样式用 `bottom: calc(100% + 8px)` 贴在触发器上方；向下展开那一档只加 `top`
 * 的话，两端同时被约束，面板会被拉伸成从触发器上方一直铺到下方——所以它必须把
 * `bottom` 显式还原成 `auto`。这条声明属于本包的样式，判据因此住在本包的用例里，
 * 而不是让使用方去读本包的样式源文件。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

describe('菜单面板向下展开的一档', () => {
  it('把 bottom 显式还原成 auto', () => {
    const source = readFileSync(
      path.resolve(
        path.dirname(fileURLToPath(import.meta.url)),
        '../../../src/shared/ui/composer-menu.module.css',
      ),
      'utf8',
    );
    expect(source).toMatch(/\.fromBelow\s*\{[^}]*bottom:\s*auto/u);
  });
});
