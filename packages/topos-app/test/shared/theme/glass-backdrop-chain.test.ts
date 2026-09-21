/**
 * 玻璃与采样底之间不能夹着不透明工作纸。
 *
 * 主内容的玻璃角色挂在外层 Layout，而真正覆盖整屏的 `[data-main]` 是它的后代。此前只在
 * “用户设置壁纸”时让后代透明，默认主题下它仍刷满 `--workspace-surface`，于是采样底和
 * workspace blur 都被完整遮住。这里钉的是整条默认链，而不是某个透明度数字。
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

describe('默认主题的玻璃采样链', () => {
  it('所有非实色模式都移除主内容后代的不透明工作纸', () => {
    const start = SHEET.indexOf("html[data-glass-mode]:not([data-glass-mode='opaque'])");
    const selector = start < 0 ? undefined : SHEET.slice(start, SHEET.indexOf('}', start) + 1);

    expect(selector).toBeDefined();
    expect(selector).toContain(":not([data-glass-mode='opaque'])");
    expect(selector).toContain("[data-glass-surface='workspace']");
    expect(selector).toContain('[data-main]');
    expect(selector).toContain('background: transparent');
    expect(selector).not.toContain("[data-bg-image='on']");
  });
});
