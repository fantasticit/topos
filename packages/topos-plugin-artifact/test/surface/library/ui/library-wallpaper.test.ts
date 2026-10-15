/**
 * 「我的文件」那张表在壁纸档把组件库刷的两层底一起让开、面只读同一个内容层 token
 * （自 App 的壁纸样式审计迁入，硬切 C3c）。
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
).replace(/\/\*[\s\S]*?\*\//gu, '');

it('壁纸档下表格与表头的底都让给内容层 token', () => {
  const rules = [...css.matchAll(/([^{}]+)\{([^}]*)\}/gu)].map((match) => ({
    selector: (match[1] ?? '').trim(),
    body: match[2] ?? '',
  }));
  const wallpaper = rules.filter(
    (rule) =>
      rule.selector.includes("[data-bg-image='on']") &&
      /background:\s*var\(--surface-content\)/u.test(rule.body),
  );

  expect(wallpaper.some((rule) => rule.selector.includes(':global(.ant-table)'))).toBe(true);
  expect(wallpaper.some((rule) => rule.selector.includes('.ant-table-thead'))).toBe(true);
});

it('面板不写实色 `var(--card)`，读的是内容层 token', () => {
  expect(/background:[^;]*var\(--card\)/u.test(css)).toBe(false);
  expect(css.includes('var(--surface-content)')).toBe(true);
});
