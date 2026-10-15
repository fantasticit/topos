// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it, vi } from 'vitest';

import { paintSurfaceScheme, surfaceSchemeOf } from '@/surface/diagnostics/appearance.js';

const SHEET = readFileSync(
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/surface/standalone.css'),
  'utf8',
).replace(/\/\*[\s\S]*?\*\//gu, '');

describe('诊断界面的明暗档', () => {
  it('样式表不按系统偏好取暗色：亮色应用里不能因系统暗色画出黑底', () => {
    expect(SHEET).not.toMatch(/prefers-color-scheme/u);
    expect(SHEET).toMatch(/:root\[data-scheme=['"]dark['"]\]/u);
    // 缺省档声明为亮色；`light dark` 会让浏览器按系统偏好给 iframe 画不透明底。
    expect(SHEET).not.toMatch(/color-scheme:\s*light\s+dark/u);
  });

  it('取平台给的明暗档，读不到就落回亮色', async () => {
    const dark = vi.fn(async () => ({ appearance: { scheme: 'dark' } }));
    expect(await surfaceSchemeOf({ call: dark })).toBe('dark');
    expect(dark).toHaveBeenCalledWith('appearance.tokens');
    expect(await surfaceSchemeOf({ call: async () => ({ appearance: {} }) })).toBe('light');
    expect(
      await surfaceSchemeOf({
        call: async () => {
          throw new Error('unavailable');
        },
      }),
    ).toBe('light');
  });

  it('把档位写到根元素，token 选择器与 color-scheme 同步', () => {
    const root = document.createElement('html');
    paintSurfaceScheme(root, 'dark');
    expect(root.dataset['scheme']).toBe('dark');
    expect(root.style.colorScheme).toBe('dark');
    paintSurfaceScheme(root, 'light');
    expect(root.dataset['scheme']).toBe('light');
    expect(root.style.colorScheme).toBe('light');
  });
});
