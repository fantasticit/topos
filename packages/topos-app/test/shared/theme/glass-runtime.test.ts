import { describe, expect, it } from 'vitest';

import { startGlassRuntime, type GlassEngine } from '@/shared/theme/glass-runtime.js';
import type { TransparencyQuery } from '@/shared/theme/glass-capability.js';

describe('液态玻璃运行时', () => {
  it('Chromium 折射启用时接管四档表面，并在停止时全部释放', async () => {
    const selectors: string[] = [];
    let stopped = 0;
    const engine: GlassEngine = {
      supported: () => true,
      watch: (_root, selector) => {
        selectors.push(selector);
        return { stop: () => (stopped += 1) };
      },
    };
    const query: TransparencyQuery = {
      matches: false,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    };
    const root = document.createElement('html');
    const surfaces = document.createElement('body');

    const stop = await startGlassRuntime({
      root,
      surfaces,
      query,
      chromiumCandidate: true,
      loadEngine: async () => engine,
    });

    expect(root.dataset.glassMode).toBe('refracted');
    expect(selectors).toEqual([
      "[data-glass-surface='workspace']",
      "[data-glass-surface='navigation']",
      "[data-glass-surface='composer']",
      "[data-glass-surface='overlay'], .ant-dropdown-menu, .ant-select-dropdown, .ant-popover-container, [data-document-overlay] > [data-overlay-motion] > *",
    ]);

    stop();
    expect(stopped).toBe(4);
  });

  it('系统切换降低透明度时释放折射，恢复后重新接管表面', async () => {
    let listener: (() => void) | undefined;
    let stopped = 0;
    const engine: GlassEngine = {
      supported: () => true,
      watch: () => ({ stop: () => (stopped += 1) }),
    };
    const query: TransparencyQuery = {
      matches: false,
      addEventListener: (_type, next) => {
        listener = next;
      },
      removeEventListener: () => undefined,
    };
    const root = document.createElement('html');

    await startGlassRuntime({
      root,
      surfaces: document.body,
      query,
      chromiumCandidate: true,
      loadEngine: async () => engine,
    });

    Object.defineProperty(query, 'matches', { configurable: true, value: true });
    listener?.();
    expect(root.dataset.glassMode).toBe('opaque');
    expect(stopped).toBe(4);

    Object.defineProperty(query, 'matches', { configurable: true, value: false });
    listener?.();
    expect(root.dataset.glassMode).toBe('refracted');
    expect(stopped).toBe(4);
  });

  it('折射引擎装载失败时保留 CSS 模糊降级，不阻断应用启动', async () => {
    const root = document.createElement('html');
    const query: TransparencyQuery = {
      matches: false,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    };

    await expect(
      startGlassRuntime({
        root,
        surfaces: document.body,
        query,
        chromiumCandidate: true,
        loadEngine: () => Promise.reject(new Error('engine unavailable')),
      }),
    ).resolves.toEqual(expect.any(Function));
    expect(root.dataset.glassMode).toBe('blurred');
  });
});
