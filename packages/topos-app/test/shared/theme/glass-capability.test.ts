import { describe, expect, it } from 'vitest';

import {
  applyGlassMode,
  installGlassMode,
  resolveGlassMode,
  type TransparencyQuery,
} from '@/shared/theme/glass-capability.js';

describe('液态玻璃能力裁决', () => {
  it('系统要求降低透明度时，关闭所有折射与模糊', () => {
    const mode = resolveGlassMode({
      reducedTransparency: true,
      nativeGlass: true,
      svgBackdropFilter: true,
    });

    expect(mode).toBe('opaque');
  });

  it('原生材质可用时优先交给系统实现', () => {
    const mode = resolveGlassMode({
      reducedTransparency: false,
      nativeGlass: true,
      svgBackdropFilter: true,
    });

    expect(mode).toBe('native');
  });

  it('没有原生材质但支持 SVG 背景滤镜时启用真实折射', () => {
    const mode = resolveGlassMode({
      reducedTransparency: false,
      nativeGlass: false,
      svgBackdropFilter: true,
    });

    expect(mode).toBe('refracted');
  });

  it('把裁决结果写到根节点，供所有表面共享同一条判据', () => {
    const root = document.createElement('html');

    applyGlassMode(root, {
      reducedTransparency: false,
      nativeGlass: false,
      svgBackdropFilter: true,
    });

    expect(root.dataset.glassMode).toBe('refracted');
  });

  it('系统透明度偏好变化时同步切换，并在停止后释放监听', () => {
    let listener: (() => void) | undefined;
    let removed: (() => void) | undefined;
    const query: TransparencyQuery = {
      matches: false,
      addEventListener: (_type, next) => {
        listener = next;
      },
      removeEventListener: (_type, next) => {
        removed = next;
      },
    };
    const root = document.createElement('html');
    const stop = installGlassMode({ root, query, nativeGlass: false, svgBackdropFilter: true });

    expect(root.dataset.glassMode).toBe('refracted');
    Object.defineProperty(query, 'matches', { value: true });
    listener?.();
    expect(root.dataset.glassMode).toBe('opaque');

    stop();
    expect(removed).toBe(listener);
  });
});
