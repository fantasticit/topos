/**
 * 勾选文件时复选框不做形变动画（勾形缩放越过终点再回弹）。原先是 App 侧的浏览器用例；
 * 迁进隔离界面后改为守住那一条样式声明本身（硬切 C3c）。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, it } from 'vitest';

const css = readFileSync(
  path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../../../src/surface/library/ui/app-library.module.css',
  ),
  'utf8',
);

it('表格里的复选框与它的落定动效一律不过渡', () => {
  const rule =
    /\.table :global\(\.ant-checkbox\),\s*\.table :global\(\.ant-checkbox::after\)\s*\{([^}]*)\}/u.exec(
      css,
    );

  expect(rule?.[1]).toMatch(/transition:\s*none/u);
});
