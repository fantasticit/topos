/** 页面标题与任务标题共享整窗标题栏的垂直几何。 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const WORKBAR = readFileSync(
  path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../../src/app/shell/app-workbar.module.css',
  ),
  'utf8',
).replace(/\/\*[\s\S]*?\*\//gu, '');

function declaration(selector: string, property: string): string | undefined {
  return new RegExp(`${selector}\\s*\\{[^}]*?\\b${property}:\\s*([^;}]+)`, 'u')
    .exec(WORKBAR)?.[1]
    ?.trim();
}

const PANE_BAR = "\\.bar\\[data-workbar-layout='pane'\\]";
const PANE_CONTENT = "\\.content\\[data-workbar-content-layout='pane'\\]";

describe('独立页面的标题带', () => {
  it('标题栏高度读取跨平台窗口几何', () => {
    expect(declaration('\\.bar', 'min-height')).toBe('var(--shell-titlebar-height, 54px)');
  });

  it('页面标题只在 macOS 覆盖式标题栏下恢复独立起始区', () => {
    expect(declaration(PANE_BAR, 'padding-block')).toBe('10px var(--space-title-scroll-gap)');
    expect(WORKBAR).toContain("html[data-platform='macos'][data-titlebar='overlay']");
    expect(WORKBAR).toContain('var(--space-title-scroll-gap)');
    expect(declaration(PANE_CONTENT, 'min-height')).toBe('0');
    expect(declaration('\\.content', 'min-height')).toBe('42px');
  });
});
