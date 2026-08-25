/**
 * 侧栏字标只复用品牌方给定的 PNG，不再维护一份会漂移的内联图形。
 * 契约落在资源来源与品牌名单一来源上，不绑定视觉实现细节。
 */
import { cleanup, render } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AppSidebar } from '@/AppSidebar.js';
import { BrandLockup } from '@/BrandLockup.js';
import { initialState } from '@/app-state.js';
import { BRAND_NAME } from '@/brand.js';

afterEach(() => {
  cleanup();
});

const srcDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../src');
const CSS = readFileSync(path.join(srcDir, 'brand-lockup.module.css'), 'utf8');
const TSX = readFileSync(path.join(srcDir, 'BrandLockup.tsx'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/\/\/[^\n]*/g, '');
const TOKENS = readFileSync(path.join(srcDir, 'tokens.css'), 'utf8');

describe('字标呈现统一的象外品牌', () => {
  it('名字只取 BRAND_NAME', () => {
    render(<BrandLockup />);
    const lockup = document.querySelector('[data-brand-lockup]');
    const name = lockup?.querySelector('[data-brand-name]');

    expect(lockup?.getAttribute('data-brand-lockup')).toBe(BRAND_NAME);
    expect(name?.getAttribute('data-brand-name')).toBe(BRAND_NAME);
  });

  it('直接使用指定 PNG，并给标志提供无障碍名字', () => {
    render(<BrandLockup />);
    const lockup = document.querySelector('[data-brand-lockup]');
    const mark = lockup?.querySelector('img');

    expect(mark?.getAttribute('role')).toBe('img');
    expect(mark?.getAttribute('aria-label')).toBe(BRAND_NAME);
    expect(mark?.getAttribute('src')).toContain('xiangwai-white-background-mark.png');
    expect(lockup?.querySelector('svg')).toBeNull();
  });

  it('侧栏品牌区不在标志后显示应用版本号', () => {
    render(<AppSidebar state={initialState()} dispatch={vi.fn()} workspaces={[]} />);
    const lockup = document.querySelector('[data-brand-lockup]');

    expect(lockup?.querySelector('[data-app-version]')).toBeNull();
  });

  it('品牌与侧栏动作位于同一个标题行，动作排在品牌右侧', () => {
    render(<AppSidebar state={initialState()} dispatch={vi.fn()} workspaces={[]} />);
    const header = document.querySelector('[data-sidebar-brand-header]');
    const lockup = document.querySelector('[data-brand-lockup]');
    const tools = document.querySelector('[data-sidebar-tools]');

    expect(header).not.toBeNull();
    expect(Array.from(header?.children ?? [])).toEqual([lockup, tools]);
  });
});

describe('旧字标实现已经退役', () => {
  it('组件只引用给定资源，不再复制内联 SVG', () => {
    expect(TSX).toContain('xiangwai-white-background-mark.png');
    expect(TSX).not.toMatch(/<svg|<rect|\bfill=/);
  });

  it('组件不再维护旧品牌专用颜色', () => {
    expect(CSS.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []).toEqual([]);
    expect(TSX.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []).toEqual([]);
    expect(TOKENS).not.toContain('--logo-accent');
  });
});
