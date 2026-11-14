/**
 * 侧栏字标只复用品牌方给定的 PNG，不再维护一份会漂移的内联图形。
 * 契约落在资源来源与品牌名单一来源上，不绑定视觉实现细节。
 */
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { initialState } from '@/app/composition/app-state.js';
import { AppSidebar } from '@/app/shell/AppSidebar.js';
import { BRAND_NAME } from '@/shared/lib/brand.js';
import { BrandLockup } from '@/shared/ui/BrandLockup.js';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const srcDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src');
const CSS = readFileSync(path.join(srcDir, 'shared/ui/brand-lockup.module.css'), 'utf8');
const SIDEBAR_CSS = readFileSync(path.join(srcDir, 'shared/ui/sidebar.module.css'), 'utf8');
const TSX = readFileSync(path.join(srcDir, 'shared/ui/BrandLockup.tsx'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/\/\/[^\n]*/g, '');
const TOKENS = readFileSync(path.join(srcDir, 'shared/theme/tokens.css'), 'utf8');
const TRANSCRIPT_TSX = readFileSync(
  path.join(srcDir, 'features/conversation/ui/transcript/AppTranscript.tsx'),
  'utf8',
);

describe('字标呈现统一的小搭品牌', () => {
  it('名字只取 BRAND_NAME', () => {
    render(<BrandLockup />);
    const lockup = document.querySelector('[data-brand-lockup]');
    const artwork = lockup?.querySelector('img');

    expect(lockup?.getAttribute('data-brand-lockup')).toBe(BRAND_NAME);
    expect(artwork?.getAttribute('alt')).toBe(BRAND_NAME);
  });

  it('目录树使用透明底的紧凑横版艺术字标图片', () => {
    render(<BrandLockup />);
    const lockup = document.querySelector('[data-brand-lockup]');
    const artwork = lockup?.querySelector('img');
    const lockupRule = CSS.match(/\.lockup\s*\{[^}]*\}/u)?.[0] ?? '';

    expect(artwork?.getAttribute('src')).toContain('xiaoda-lockup.png');
    expect(CSS).toMatch(/\.artwork\s*\{[\s\S]*?height:\s*36px/);
    expect(lockupRule).not.toMatch(/background:|border:|box-shadow:/);
    expect(SIDEBAR_CSS).toMatch(/\.brandHeader\s*>\s*:first-child\s*\{[\s\S]*?flex:\s*0 1 auto/);
  });

  it('直接使用指定 PNG，并给整张字标提供无障碍名字', () => {
    render(<BrandLockup />);
    const lockup = document.querySelector('[data-brand-lockup]');
    const artwork = lockup?.querySelector('img');

    expect(artwork?.getAttribute('alt')).toBe(BRAND_NAME);
    expect(artwork?.getAttribute('src')).toContain('xiaoda-lockup.png');
    expect(lockup?.querySelector('svg')).toBeNull();
  });

  it('暗色主题使用完整独立资产，且品牌名称只向读屏暴露一次', () => {
    render(<BrandLockup />);
    const lockup = document.querySelector('[data-brand-lockup]');
    const light = lockup?.querySelector('img[data-brand-theme="light"]');
    const dark = lockup?.querySelector('img[data-brand-theme="dark"]');

    expect(light?.getAttribute('src')).toContain('xiaoda-lockup.png');
    expect(dark?.getAttribute('src')).toContain('xiaoda-lockup-dark.png');
    expect(light?.getAttribute('alt')).toBe(BRAND_NAME);
    expect(dark?.getAttribute('alt')).toBe('');
    expect(dark?.getAttribute('aria-hidden')).toBe('true');
    expect(lockup?.querySelectorAll(`img[alt="${BRAND_NAME}"]`)).toHaveLength(1);
  });

  it('产品头像使用固定头像资产，不复用桌宠图像', () => {
    expect(TRANSCRIPT_TSX).toContain('ProductAvatar');
    expect(TRANSCRIPT_TSX).not.toContain('xiaoda-pet.png');
  });

  it('侧栏品牌区不在标志后显示应用版本号', () => {
    render(<AppSidebar state={initialState()} dispatch={vi.fn()} workspaces={[]} />);
    const lockup = document.querySelector('[data-brand-lockup]');

    expect(lockup?.querySelector('[data-app-version]')).toBeNull();
  });
});

describe('旧字标实现已经退役', () => {
  it('组件只引用给定资源，不再复制内联 SVG', () => {
    expect(TSX).toContain('xiaoda-lockup.png');
    expect(TSX).not.toMatch(/<svg|<rect|\bfill=/);
  });

  it('组件不再维护旧品牌专用颜色', () => {
    expect(CSS.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []).toEqual([]);
    expect(TSX.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []).toEqual([]);
    expect(TOKENS).not.toContain('--logo-accent');
  });
});

describe('设置旁的桌面版本', () => {
  it('将桌面壳返回的版本放在设置按钮旁，收起后仍可打开设置', async () => {
    const getVersion = vi.fn().mockResolvedValue('4.5.6');
    vi.stubGlobal('__TAURI__', { app: { getVersion } });
    const state = initialState();
    const dispatch = vi.fn();
    const { container, rerender } = render(
      <AppSidebar state={state} dispatch={dispatch} workspaces={[]} />,
    );
    const settings = container.querySelector('[data-open-settings]');
    const version = await waitFor(() => {
      const node = settings?.parentElement?.querySelector('[data-app-version="4.5.6"]');
      expect(node).toBeInstanceOf(HTMLElement);
      return node;
    });
    expect(version?.previousElementSibling).toBe(settings);

    rerender(
      <AppSidebar
        state={{ ...state, sidebarCollapsed: true }}
        dispatch={dispatch}
        workspaces={[]}
      />,
    );
    expect(container.querySelector('[data-app-version]')).toBeNull();
    const collapsedSettings = container.querySelector('[data-open-settings]') as HTMLElement;
    fireEvent.click(collapsedSettings);
    expect(dispatch).toHaveBeenCalledWith({ type: 'open-settings' });
  });

  it('读取失败时保留可操作的设置入口', async () => {
    const getVersion = vi.fn().mockRejectedValue(new Error('版本不可用'));
    vi.stubGlobal('__TAURI__', { app: { getVersion } });
    const dispatch = vi.fn();
    const { container } = render(
      <AppSidebar state={initialState()} dispatch={dispatch} workspaces={[]} />,
    );
    await waitFor(() => expect(getVersion).toHaveBeenCalled());
    expect(container.querySelector('[data-app-version]')).toBeNull();
    fireEvent.click(container.querySelector('[data-open-settings]') as HTMLElement);
    expect(dispatch).toHaveBeenCalledWith({ type: 'open-settings' });
  });
});
