import { describe, expect, it } from 'vitest';
import { resolveBackgroundComposition } from '@/shared/theme/background-composition.js';

describe('背景合成约束', () => {
  it('用户可见度直接映射媒体强度，不按主题二次衰减', () => {
    for (const scheme of ['light', 'dark'] as const) {
      expect(resolveBackgroundComposition({ visibility: 100, scheme }).backgroundAlpha).toBe(1);
      expect(resolveBackgroundComposition({ visibility: 34, scheme }).backgroundAlpha).toBe(0.34);
      expect(resolveBackgroundComposition({ visibility: 0, scheme }).backgroundAlpha).toBe(0);
    }
  });
  it('内容浓度限制在阅读安全范围，稳定表面保持不透明', () => {
    const value = resolveBackgroundComposition({ visibility: 100, panelOpacity: 0, blur: 40 });
    expect(value.panelOpacity).toBe(0.52);
    expect(value.blur).toBe(20);
    expect(value.stableOpacity).toBe(1);
  });
  it('系统减少透明与动态分别降级，Windows 保留实色窗口', () => {
    const transparent = resolveBackgroundComposition({ visibility: 80, reduceTransparency: true });
    expect(transparent.visibility).toBe(0);
    expect(transparent.panelOpacity).toBe(1);
    const motion = resolveBackgroundComposition({
      visibility: 80,
      reduceMotion: true,
      platform: 'windows',
    });
    expect(motion.playMedia).toBe(false);
    expect(motion.solidWindow).toBe(true);
    expect(motion.visibility).toBe(80);
  });
});
