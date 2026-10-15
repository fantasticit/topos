// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

import { paintSurfaceRoot, surfaceAppearanceOf } from '@/surface/appearance.js';

describe('MCP surface 外观接缝', () => {
  it('以平台外观为准，并把明暗、字号和字体平滑落到文档根', async () => {
    const call = vi.fn(async () => ({
      appearance: { scheme: 'dark', typeSize: 16, fontSmoothing: false },
    }));

    const appearance = await surfaceAppearanceOf({ call });
    paintSurfaceRoot(document.documentElement, appearance);

    expect(call).toHaveBeenCalledWith('appearance.tokens');
    expect(appearance).toEqual({ scheme: 'dark', typeSize: 16, fontSmoothing: false });
    expect(document.documentElement.dataset['scheme']).toBe('dark');
    expect(document.documentElement.dataset['fontSmoothing']).toBe('off');
    expect(document.documentElement.style.getPropertyValue('--type-size')).toBe('16px');
  });

  it('平台外观不可用时退回亮色，不猜系统设置', async () => {
    const appearance = await surfaceAppearanceOf({
      call: vi.fn(async () => Promise.reject(new Error('unavailable'))),
    });

    expect(appearance).toEqual({ scheme: 'light' });
  });
});
