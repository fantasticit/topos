import { afterEach, describe, expect, it, vi } from 'vitest';

import { connectArtwork } from '@/illustrated/binding.js';
import type { ArtworkElement } from '@/illustrated/loader.js';

afterEach(() => vi.unstubAllGlobals());

describe('静态角色的布局恢复', () => {
  it('隐藏页面恢复或改变宽度后，按钮按新尺寸绘制静态帧', () => {
    let resize = () => undefined as void;
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          resize = callback;
        }
        observe() {}
        disconnect() {}
      },
    );
    vi.stubGlobal(
      'MutationObserver',
      class {
        observe() {}
        disconnect() {}
      },
    );
    vi.stubGlobal('window', { RubberHose: { calm: true, now: 0 } });
    // 隐藏祖先使可用宽度为零，上游此前已退回原始绘制宽度。
    let availableWidth = 0;
    let fittedWidth = 300;
    const renderedWidths: number[] = [];
    const artwork = {
      fit: () => {
        fittedWidth = availableWidth || 300;
      },
      frame: () => {
        renderedWidths.push(fittedWidth);
      },
    } as unknown as ArtworkElement;
    const root = Object.assign(new EventTarget(), { closest: () => null });
    const stop = connectArtwork(artwork, root as unknown as HTMLElement, 'button');
    try {
      availableWidth = 68;
      resize();
      expect(renderedWidths.at(-1)).toBe(68);
      availableWidth = 48;
      resize();
      expect(renderedWidths.at(-1)).toBe(48);
    } finally {
      stop();
    }
  });
});
