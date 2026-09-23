import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { AGENT_COLLABORATION_SURFACE } from '@/browser.js';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src');

function sheet(file: string): string {
  return readFileSync(path.join(SRC, file), 'utf8').replace(/\/\*[\s\S]*?\*\//gu, '');
}

function blockOf(text: string, selector: string): string {
  const start = text.indexOf(selector);
  return start < 0 ? '' : text.slice(start, text.indexOf('}', start));
}

describe('智能体页面滚动范围', () => {
  it('声明为普通页面，由宿主正文提供页边距与滚动', () => {
    expect(AGENT_COLLABORATION_SURFACE.layout).toBe('page');
  });

  it('根容器与页签正文都不再建立内部滚动范围', () => {
    const css = sheet('surface/collaboration-pane.module.css');
    const root = blockOf(css, '.workbench {');
    const tabs = blockOf(css, '.tabs :global(.ant-tabs-body-holder) {');

    expect(root).not.toMatch(/padding(-inline|-left|-right)?\s*:/u);
    expect(root).not.toMatch(/overflow(?:-y)?\s*:\s*(auto|scroll|hidden)/u);
    expect(tabs).toMatch(/overflow\s*:\s*visible/u);
  });
});
